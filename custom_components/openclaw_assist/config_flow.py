"""Setup screens for OpenClaw Assist."""

from collections.abc import Mapping
from typing import Any

import voluptuous as vol
from yarl import URL

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult
from homeassistant.const import CONF_TOKEN, CONF_URL
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .api import AssistClient, AssistError
from .const import CONF_CLIENT_ID, CONF_CODE, DOMAIN

ERRORS = {
    "cannot_connect",
    "invalid_code",
    "too_many_attempts",
    "agent_not_configured",
    "unsupported_version",
}


def _clean_url(value: str) -> str | None:
    try:
        url = URL(value.strip())
    except ValueError:
        return None
    if url.scheme not in ("http", "https") or not url.host or url.user:
        return None
    return str(url.with_query(None).with_fragment(None)).rstrip("/")


class AssistConfigFlow(ConfigFlow, domain=DOMAIN):
    """Pairs Home Assistant with the OpenClaw plugin."""

    VERSION = 1

    async def _pair(self, url: str, code: str) -> tuple[dict[str, Any], str | None]:
        """Return the paired client, or the error to show."""
        try:
            client = AssistClient(async_get_clientsession(self.hass), url)
            return await client.pair(code), None
        except AssistError as err:
            return {}, err.code if err.code in ERRORS else "unknown"

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for the Gateway's address and a pairing code."""
        errors: dict[str, str] = {}
        if user_input is not None:
            if (url := _clean_url(user_input[CONF_URL])) is None:
                errors[CONF_URL] = "invalid_url"
            else:
                # Checked before pairing, so a duplicate doesn't use up the code.
                self._async_abort_entries_match({CONF_URL: url})
                paired, error = await self._pair(url, user_input[CONF_CODE])
                if error is None:
                    return self.async_create_entry(
                        title=f"OpenClaw ({paired['agent']})",
                        data={
                            CONF_URL: url,
                            CONF_TOKEN: paired["token"],
                            CONF_CLIENT_ID: paired["client_id"],
                        },
                    )
                errors["base"] = error
        schema = vol.Schema({vol.Required(CONF_URL): str, vol.Required(CONF_CODE): str})
        return self.async_show_form(
            step_id="user",
            data_schema=self.add_suggested_values_to_schema(
                schema, {CONF_URL: (user_input or {}).get(CONF_URL)}
            ),
            errors=errors,
        )

    async def async_step_reauth(
        self, entry_data: Mapping[str, Any]
    ) -> ConfigFlowResult:
        """Handle a revoked token."""
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for a new pairing code."""
        entry = self._get_reauth_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            paired, error = await self._pair(entry.data[CONF_URL], user_input[CONF_CODE])
            if error is None:
                return self.async_update_reload_and_abort(
                    entry,
                    data_updates={
                        CONF_TOKEN: paired["token"],
                        CONF_CLIENT_ID: paired["client_id"],
                    },
                )
            errors["base"] = error
        return self.async_show_form(
            step_id="reauth_confirm",
            data_schema=vol.Schema({vol.Required(CONF_CODE): str}),
            description_placeholders={"url": entry.data[CONF_URL]},
            errors=errors,
        )
