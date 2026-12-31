"""Use an OpenClaw agent as a Home Assistant conversation agent."""

import logging

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_TOKEN, CONF_URL, Platform
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed, ConfigEntryNotReady
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .api import AssistClient, AssistError, Unauthorized
from .const import CONF_CLIENT_ID

_LOGGER = logging.getLogger(__name__)
PLATFORMS = [Platform.CONVERSATION]

type AssistConfigEntry = ConfigEntry[AssistClient]


def _client(hass: HomeAssistant, entry: AssistConfigEntry) -> AssistClient:
    return AssistClient(
        async_get_clientsession(hass), entry.data[CONF_URL], entry.data[CONF_TOKEN]
    )


async def async_setup_entry(hass: HomeAssistant, entry: AssistConfigEntry) -> bool:
    """Connect to the plugin."""
    client = _client(hass, entry)
    try:
        await client.status()
    except Unauthorized as err:
        raise ConfigEntryAuthFailed(str(err)) from err
    except AssistError as err:
        raise ConfigEntryNotReady(str(err)) from err
    entry.runtime_data = client
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: AssistConfigEntry) -> bool:
    """Unload the conversation agent."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def async_remove_entry(hass: HomeAssistant, entry: AssistConfigEntry) -> None:
    """Revoke the token when the integration is removed."""
    try:
        await _client(hass, entry).unpair()
    except AssistError as err:
        _LOGGER.warning(
            "Could not revoke the token (%s). Revoke client %s in OpenClaw",
            err,
            entry.data.get(CONF_CLIENT_ID),
        )
