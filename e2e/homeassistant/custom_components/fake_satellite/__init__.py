"""A voice device without audio, for the end-to-end test."""

from homeassistant.components import conversation
from homeassistant.components.assist_satellite import (
    DOMAIN as SATELLITE_DOMAIN,
    AssistSatelliteConfiguration,
    AssistSatelliteEntity,
    AssistSatelliteEntityFeature,
)
from homeassistant.core import Context, SupportsResponse
from homeassistant.helpers import area_registry as ar, entity_registry as er
from homeassistant.helpers.entity_component import DATA_INSTANCES


class FakeSatellite(AssistSatelliteEntity):
    """Records announcements instead of playing them."""

    _attr_name = "Fake satellite"
    _attr_unique_id = "fake"
    _attr_supported_features = AssistSatelliteEntityFeature.ANNOUNCE

    def __init__(self):
        self.announced = []

    @property
    def extra_state_attributes(self):
        return {"announced": list(self.announced)}

    def async_get_configuration(self):
        return AssistSatelliteConfiguration([], [], 1)

    async def async_set_configuration(self, config):
        pass

    def on_pipeline_event(self, event):
        pass

    async def async_internal_announce(self, message=None, **kwargs):
        self.announced.append(message)
        self.async_write_ha_state()


async def async_setup(hass, config):
    satellite = FakeSatellite()
    await hass.data[DATA_INSTANCES][SATELLITE_DOMAIN].async_add_entities([satellite])
    area = ar.async_get(hass).async_get_or_create("Den")
    er.async_get(hass).async_update_entity(satellite.entity_id, area_id=area.id)

    async def ask(call):
        result = await conversation.async_converse(
            hass,
            call.data["text"],
            call.data.get("conversation_id"),
            Context(),
            agent_id=call.data["agent_id"],
            satellite_id=satellite.entity_id,
        )
        return result.as_dict()

    async def set_state(call):
        satellite._set_state(call.data["state"])

    hass.services.async_register(
        "fake_satellite", "ask", ask, supports_response=SupportsResponse.ONLY
    )
    hass.services.async_register("fake_satellite", "set_state", set_state)
    return True
