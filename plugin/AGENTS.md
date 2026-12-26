# Obsidian adapter

The #104 desktop pilot requires explicit local opt-in and separate host
qualification. Keep the synthetic and native admission rules intact.
Keep UI work bounded: use the admitted session/transport and guarded original
navigation, never perform extraction or SQLite writes in the renderer. Preserve
strict versus verified-candidate disclosure and invalidate stale operations.
See [pilot guide](../docs/implementation/obsidian-pilot.md).
