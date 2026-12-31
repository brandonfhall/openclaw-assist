"""Client for the OpenClaw plugin's HTTP API."""

from collections.abc import AsyncGenerator
import json
from typing import Any

from aiohttp import ClientError, ClientResponse, ClientSession, ClientTimeout

from .const import PROTOCOL

PATH = "/openclaw-assist/v1"
SHORT_TIMEOUT = ClientTimeout(total=15)
# The plugin ends a slow answer itself, after 15 minutes at most.
ASK_TIMEOUT = ClientTimeout(total=None, sock_connect=10, sock_read=16 * 60)


class AssistError(Exception):
    """The plugin refused a request or failed to answer it."""

    def __init__(self, code: str) -> None:
        """Keep the plugin's error code."""
        super().__init__(code)
        self.code = code


class CannotConnect(AssistError):
    """The plugin can't be reached."""

    def __init__(self) -> None:
        """Set the code."""
        super().__init__("cannot_connect")


class Unauthorized(AssistError):
    """The token was revoked."""


class AssistClient:
    """Talks to one OpenClaw Gateway."""

    def __init__(self, session: ClientSession, url: str, token: str = "") -> None:
        """Set up the client."""
        self._session = session
        self._base = url.rstrip("/") + PATH
        self._headers = {"Authorization": f"Bearer {token}"} if token else {}

    async def pair(self, code: str) -> dict[str, Any]:
        """Swap a one-use code for a token."""
        return self._checked(await self._call("POST", "/pair", {"code": code}))

    async def status(self) -> dict[str, Any]:
        """Check the connection and the token."""
        return self._checked(await self._call("GET", "/status"))

    async def unpair(self) -> None:
        """Remove this client's own token."""
        await self._call("DELETE", "/pair")

    async def ask(
        self, conversation_id: str, text: str, room: str | None
    ) -> AsyncGenerator[str]:
        """Ask a question and yield the answer as it is written."""
        body = {"conversation_id": conversation_id, "text": text, "room": room or ""}
        try:
            async with self._session.post(
                self._base + "/ask",
                json=body,
                headers=self._headers,
                timeout=ASK_TIMEOUT,
                allow_redirects=False,
            ) as response:
                await self._raise_for_error(response)
                async for line in response.content:
                    event = json.loads(line)
                    if event["type"] == "text":
                        yield event["text"]
                    elif event["type"] == "done":
                        return
                    elif event["type"] == "error":
                        raise AssistError(event["error"])
        except (ClientError, TimeoutError) as err:
            raise CannotConnect from err
        except (ValueError, KeyError, TypeError) as err:
            raise AssistError("invalid_response") from err
        raise AssistError("incomplete_answer")

    async def _call(
        self, method: str, path: str, body: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        try:
            # A redirect could send the token to another host.
            async with self._session.request(
                method,
                self._base + path,
                json=body,
                headers=self._headers,
                timeout=SHORT_TIMEOUT,
                allow_redirects=False,
            ) as response:
                await self._raise_for_error(response)
                result = await response.json()
        except (ClientError, TimeoutError) as err:
            raise CannotConnect from err
        except ValueError as err:
            raise AssistError("invalid_response") from err
        if not isinstance(result, dict):
            raise AssistError("invalid_response")
        return result

    @staticmethod
    async def _raise_for_error(response: ClientResponse) -> None:
        if response.status == 200:
            return
        try:
            code = (await response.json())["error"]
        except (ClientError, ValueError, KeyError, TypeError):
            code = None
        if not isinstance(code, str):
            # Not the plugin: a proxy, or a Gateway that is still starting.
            raise CannotConnect
        if response.status == 401:
            raise Unauthorized(code)
        raise AssistError(code)

    @staticmethod
    def _checked(result: dict[str, Any]) -> dict[str, Any]:
        if result.get("protocol") != PROTOCOL:
            raise AssistError("unsupported_version")
        return result
