# Repository instructions

## Discord UI standard

Every Discord panel created, modified, or redesigned in this project must use Discord Components V2. This applies to ticket, configuration, music, information, help, error, and other panel or interactive menu messages.

- Build message layouts with Components V2 builders from `discord.js`, such as `ContainerBuilder`, `TextDisplayBuilder`, `SectionBuilder`, `SeparatorBuilder`, `ActionRowBuilder`, `ButtonBuilder`, and `StringSelectMenuBuilder`, as appropriate.
- Send Components V2 messages with `MessageFlags.IsComponentsV2` (`1 << 15`).
- Do not use `EmbedBuilder` or legacy embed-based layouts for panels.
- Do not include legacy embeds in a message that uses Components V2.
- When changing an existing legacy panel, migrate its layout to Components V2 and preserve its behavior, interactions, permissions, and event handling.
- Keep layouts clear, consistent, and usable across screen sizes.

These rules are mandatory for all future work in this repository. When touching existing panels, migrate them to this standard.
