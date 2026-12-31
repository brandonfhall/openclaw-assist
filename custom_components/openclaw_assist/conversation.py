"""The conversation agent."""

import asyncio
from collections.abc import AsyncGenerator
import logging
from typing import Literal

from homeassistant.components import conversation
from homeassistant.components.assist_satellite import (
    DOMAIN as SATELLITE_DOMAIN,
    AssistSatelliteEntityFeature,
)
from homeassistant.const import (
    ATTR_ENTITY_ID,
    ATTR_SUPPORTED_FEATURES,
    MATCH_ALL,
    STATE_IDLE,
)
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import (
    area_registry as ar,
    device_registry as dr,
    entity_registry as er,
)
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import AssistConfigEntry
from .api import AssistError, CannotConnect, Unauthorized
from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

# How long a voice device stays silent before the answer moves to an announcement.
PATIENCE = 6
# How long a finished answer waits for the device to be free, and how often to look.
ANNOUNCE_WITHIN = 5 * 60
IDLE_CHECK = 1

LATER = "I'll get back to you."
FAILED = "Sorry, I couldn't get an answer."
UNREACHABLE = "Sorry, I can't reach OpenClaw right now."
BUSY = "I'm still working on your last question."
REVOKED = "OpenClaw needs to be paired with Home Assistant again."


async def async_setup_entry(
    hass: HomeAssistant,
    entry: AssistConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add the conversation agent."""
    async_add_entities([OpenClawAgent(entry)])


class Answer:
    """Reads an answer in the background, so that it can outlive the voice pipeline."""

    def __init__(
        self, hass: HomeAssistant, entry: AssistConfigEntry, source: AsyncGenerator[str]
    ) -> None:
        """Start reading."""
        self._queue: asyncio.Queue[str | None] = asyncio.Queue()
        self.error: AssistError | None = None
        self.task = entry.async_create_background_task(
            hass, self._read(source), "OpenClaw answer"
        )

    async def _read(self, source: AsyncGenerator[str]) -> None:
        try:
            async for text in source:
                self._queue.put_nowait(text)
        except AssistError as err:
            self.error = err
        finally:
            self._queue.put_nowait(None)

    async def next(self, patience: float | None = None) -> str | None:
        """Return the next piece, or None at the end.

        Raises TimeoutError when nothing arrives in time. No text is lost then.
        """
        async with asyncio.timeout(patience):
            piece = await self._queue.get()
        if piece is None and self.error:
            raise self.error
        return piece

    async def rest(self) -> str:
        """Wait for everything that hasn't been read yet."""
        pieces = []
        while (piece := await self.next()) is not None:
            pieces.append(piece)
        return "".join(pieces).strip()


class OpenClawAgent(conversation.ConversationEntity):
    """Passes questions to one OpenClaw agent."""

    _attr_has_entity_name = True
    _attr_name = None
    _attr_supports_streaming = True

    def __init__(self, entry: AssistConfigEntry) -> None:
        """Set up the entity."""
        self._entry = entry
        self._attr_unique_id = entry.entry_id
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name=entry.title,
            manufacturer="OpenClaw",
            entry_type=DeviceEntryType.SERVICE,
        )

    @property
    def supported_languages(self) -> list[str] | Literal["*"]:
        """Answer in any language."""
        return MATCH_ALL

    async def _async_handle_message(
        self,
        user_input: conversation.ConversationInput,
        chat_log: conversation.ChatLog,
    ) -> conversation.ConversationResult:
        """Answer one question."""
        source = self._entry.runtime_data.ask(
            chat_log.conversation_id, user_input.text, self._room(user_input)
        )
        answer = Answer(self.hass, self._entry, source)
        try:
            async for _ in chat_log.async_add_delta_content_stream(
                self.entity_id, self._speak(answer, self._satellite(user_input))
            ):
                pass
        except BaseException:
            # The pipeline was stopped, so nobody is waiting for the answer.
            answer.task.cancel()
            raise
        return conversation.async_get_result_from_chat_log(user_input, chat_log)

    async def _speak(
        self, answer: Answer, satellite: str | None
    ) -> AsyncGenerator[conversation.AssistantContentDeltaDict]:
        """Yield what the pipeline should say now."""
        yield {"role": "assistant"}
        spoken = False
        try:
            while (
                piece := await answer.next(PATIENCE if satellite else None)
            ) is not None:
                spoken = True
                yield {"content": piece}
            if not spoken:
                yield {"content": FAILED}
        except TimeoutError:
            assert satellite
            self._entry.async_create_background_task(
                self.hass, self._announce(answer, satellite), "OpenClaw announcement"
            )
            yield {"content": f" {LATER}" if spoken else LATER}
        except AssistError as err:
            message = self._explain(err)
            yield {"content": f" {message}" if spoken else message}

    async def _announce(self, answer: Answer, satellite: str) -> None:
        """Say the rest of the answer once the device is free."""
        try:
            message = await answer.rest() or FAILED
        except AssistError as err:
            message = self._explain(err)
        try:
            # An announcement cuts off whatever the device is doing.
            async with asyncio.timeout(ANNOUNCE_WITHIN):
                while (
                    state := self.hass.states.get(satellite)
                ) is None or state.state != STATE_IDLE:
                    await asyncio.sleep(IDLE_CHECK)
            await self.hass.services.async_call(
                SATELLITE_DOMAIN,
                "announce",
                {ATTR_ENTITY_ID: satellite, "message": message},
                blocking=True,
            )
        except (TimeoutError, HomeAssistantError) as err:
            _LOGGER.warning("Could not announce an answer on %s: %r", satellite, err)

    def _explain(self, err: AssistError) -> str:
        """Turn an error into something to say."""
        _LOGGER.warning("OpenClaw did not answer: %s", err)
        if isinstance(err, Unauthorized):
            self._entry.async_start_reauth(self.hass)
            return REVOKED
        if isinstance(err, CannotConnect):
            return UNREACHABLE
        return BUSY if err.code == "conversation_busy" else FAILED

    def _satellite(self, user_input: conversation.ConversationInput) -> str | None:
        """Return the voice device, if it can play an announcement later."""
        if not (entity_id := user_input.satellite_id):
            return None
        state = self.hass.states.get(entity_id)
        features = state.attributes.get(ATTR_SUPPORTED_FEATURES, 0) if state else 0
        return entity_id if features & AssistSatelliteEntityFeature.ANNOUNCE else None

    def _room(self, user_input: conversation.ConversationInput) -> str | None:
        """Return the name of the room the question came from."""
        area_id = None
        if user_input.satellite_id and (
            entity := er.async_get(self.hass).async_get(user_input.satellite_id)
        ):
            area_id = entity.area_id
        if (
            not area_id
            and user_input.device_id
            and (device := dr.async_get(self.hass).async_get(user_input.device_id))
        ):
            area_id = device.area_id
        area = ar.async_get(self.hass).async_get_area(area_id) if area_id else None
        return area.name if area else None
