'use strict';

const { ApplicationCommandType, ContainerBuilder, MessageFlags, TextDisplayBuilder } = require('discord.js');
const { sendPanelFollowUp } = require('../../core/interactionResponses');

function languageNotice() {
  return new ContainerBuilder().setAccentColor(0x5865f2)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      '# Interface Language\n\nRobRun currently uses English throughout. House registration, editing, and house information messages are bilingual in English and Arabic.'
    ));
}

module.exports = {
  name: 'lang',
  description: 'View the bot interface language',
  cooldown: 3,
  category: 'misc',
  botPermissions: ['SendMessages'],
  userPermissions: ['SendMessages'],
  options: [],
  type: ApplicationCommandType.ChatInput,
  command: { enabled: true, aliases: ['language'], minArgsCount: 0 },
  slashCommand: { enabled: true, ephemeral: true },

  async msgExecute(_client, message) {
    await message.channel.send({ components: [languageNotice()], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  },

  async interactionExecute(_client, interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await sendPanelFollowUp(interaction, {
      components: [languageNotice()],
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    }, 'Preparing language information.');
  },
};
