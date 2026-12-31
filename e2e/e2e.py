"""Drives Home Assistant through its own API. Runs inside its container."""

import asyncio
import json
from pathlib import Path
import sys
import time

import aiohttp

HA = "http://127.0.0.1:8123"
GATEWAY = "http://gateway:18789"
SATELLITE = "assist_satellite.fake_satellite"
CODES = sys.argv[1:]


def step(name):
    print(f"ok - {name}", flush=True)


async def main():
    async with aiohttp.ClientSession() as http:

        async def call(method, path, body=None, expect=200):
            async with http.request(method, HA + path, json=body) as response:
                text = await response.text()
                assert response.status == expect, f"{path}: {response.status} {text}"
                return json.loads(text)

        # Create a user and sign in.
        user = {"client_id": HA + "/", "name": "t", "username": "t", "password": "t", "language": "en"}
        for _ in range(120):
            try:
                auth = await call("POST", "/api/onboarding/users", user)
                break
            except (aiohttp.ClientError, AssertionError):
                await asyncio.sleep(1)
        async with http.post(
            HA + "/auth/token",
            data={"grant_type": "authorization_code", "code": auth["auth_code"], "client_id": HA + "/"},
        ) as response:
            http.headers["Authorization"] = "Bearer " + (await response.json())["access_token"]

        async def model_requests():
            async with http.get("http://model:8080/") as response:
                return json.loads(await response.text())

        async def agent():
            states = await call("GET", "/api/states")
            found = [s["entity_id"] for s in states if s["entity_id"].startswith("conversation.openclaw")]
            return found[0] if found else None

        async def ask(text, conversation_id=None):
            """Ask from the voice device. Returns what it says and how long that took."""
            started = time.monotonic()
            body = {"text": text, "agent_id": await agent()}
            if conversation_id:
                body["conversation_id"] = conversation_id
            result = await call("POST", "/api/services/fake_satellite/ask?return_response", body)
            result = result["service_response"]
            return result["response"]["speech"]["plain"]["speech"], time.monotonic() - started, result

        async def announced():
            return (await call("GET", f"/api/states/{SATELLITE}"))["attributes"]["announced"]

        async def wait_announced(count, seconds):
            for _ in range(seconds * 2):
                if len(messages := await announced()) >= count:
                    return messages
                await asyncio.sleep(0.5)
            raise AssertionError(f"no announcement: {messages}")

        async def set_state(state):
            await call("POST", "/api/services/fake_satellite/set_state", {"state": state})

        async def flow(body, flow_id=None):
            path = "/api/config/config_entries/flow" + (f"/{flow_id}" if flow_id else "")
            return await call("POST", path, body)

        # Setup screen.
        form = await flow({"handler": "openclaw_assist"})
        assert [field["name"] for field in form["data_schema"]] == ["url", "code"], form
        for url, code, error in (
            ("ftp://gateway", CODES[0], {"url": "invalid_url"}),
            ("http://gateway:1", CODES[0], {"base": "cannot_connect"}),
            (GATEWAY, "WRONG", {"base": "invalid_code"}),
        ):
            result = await flow({"url": url, "code": code}, form["flow_id"])
            assert result["errors"] == error, (url, result)
        step("the setup screen explains a bad address and a wrong code")

        result = await flow({"url": GATEWAY + "/", "code": CODES[0].lower()}, form["flow_id"])
        assert result["type"] == "create_entry" and result["title"] == "OpenClaw (voice)", result
        entry = result["result"]["entry_id"]
        for _ in range(20):
            if await agent():
                break
            await asyncio.sleep(0.5)
        step("pairing adds the conversation agent")

        speech, _, result = await ask("What is the answer?")
        assert speech == "The answer is forty two.", result
        assert result["continue_conversation"] is False
        sent = json.dumps((await model_requests())[-1]["messages"])
        assert 'in this room: \\\\\\"Den' in sent or 'in this room: \\"Den' in sent, "room missing"
        step("a question from the voice device gets an answer, and the agent knows the room")

        speech, _, result = await ask("WHICH light?", result["conversation_id"])
        assert speech == "Which one?" and result["continue_conversation"] is True, result
        assert "What is the answer?" in json.dumps((await model_requests())[-1]["messages"])
        step("follow-ups keep the conversation, and a question keeps the device listening")

        speech, took, _ = await ask("LATE please")
        assert speech == "I'll get back to you." and 5 < took < 8.5, (speech, took)
        assert await wait_announced(1, 15) == ["The answer is forty two."]
        step("a slow answer is announced later")

        speech, took, result = await ask("PAUSE please")
        assert speech == "Let me look.  I'll get back to you." or speech == "Let me look. I'll get back to you.", speech
        busy, _, _ = await ask("Hurry up", result["conversation_id"])
        assert busy == "I'm still working on your last question.", busy
        await set_state("listening")
        await asyncio.sleep(7)
        assert len(await announced()) == 1, "announced while the device was in use"
        await set_state("idle")
        assert (await wait_announced(2, 10))[1] == "The answer is forty two."
        step("a pause mid-answer works too, and the announcement waits for the device to be free")

        started = time.monotonic()
        typed = await call(
            "POST", "/api/conversation/process", {"text": "LATE please", "agent_id": await agent()}
        )
        assert typed["response"]["speech"]["plain"]["speech"] == "The answer is forty two.", typed
        assert time.monotonic() - started > 8.5
        step("typed chat waits for the whole answer")

        # Revoke the token behind Home Assistant's back.
        with open("/config/.storage/core.config_entries") as file:
            entries = json.load(file)["data"]["entries"]
        token = next(e for e in entries if e["entry_id"] == entry)["data"]["token"]
        async with http.delete(
            GATEWAY + "/openclaw-assist/v1/pair", headers={"Authorization": f"Bearer {token}"}
        ) as response:
            assert response.status == 200
        speech, _, _ = await ask("Still there?")
        assert speech == "OpenClaw needs to be paired with Home Assistant again.", speech
        async with http.ws_connect(HA + "/api/websocket") as ws:
            await ws.receive_json()
            await ws.send_json({"type": "auth", "access_token": http.headers["Authorization"][7:]})
            await ws.receive_json()
            await ws.send_json({"id": 1, "type": "config_entries/flow/progress"})
            flows = (await ws.receive_json())["result"]
        reauth = next(f for f in flows if f["handler"] == "openclaw_assist")
        result = await flow({"code": CODES[1]}, reauth["flow_id"])
        assert result["reason"] == "reauth_successful", result
        for _ in range(20):
            await asyncio.sleep(0.5)
            if (await ask("Again?"))[0] == "The answer is forty two.":
                break
        else:
            raise AssertionError("no answer after pairing again")
        step("a revoked token asks to pair again, and that fixes it")

        # run.sh stops the Gateway when this file appears, and starts it when it's gone.
        Path("/tmp/stop-gateway").touch()
        for _ in range(60):
            await asyncio.sleep(1)
            speech, took, _ = await ask("Are you up?")
            if speech == "Sorry, I can't reach OpenClaw right now.":
                break
        else:
            raise AssertionError(speech)
        assert took < 11, took
        Path("/tmp/stop-gateway").unlink()
        for _ in range(120):
            await asyncio.sleep(1)
            if (await ask("Are you up?"))[0] == "The answer is forty two.":
                break
        else:
            raise AssertionError("no answer after OpenClaw came back")
        step("it says so when OpenClaw is down, and works again without pairing once it's back")

        await asyncio.sleep(2)  # Home Assistant saves its entries after a second.
        with open("/config/.storage/core.config_entries") as file:
            entries = json.load(file)["data"]["entries"]
        token = next(e for e in entries if e["entry_id"] == entry)["data"]["token"]
        await call("DELETE", f"/api/config/config_entries/entry/{entry}")
        async with http.get(
            GATEWAY + "/openclaw-assist/v1/status", headers={"Authorization": f"Bearer {token}"}
        ) as response:
            assert response.status == 401, response.status
        step("removing the integration revokes its token")


asyncio.run(main())
