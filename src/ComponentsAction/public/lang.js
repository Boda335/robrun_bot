'use strict';

const { MessageFlags } = require('discord.js');
const languageCommand = require('../../Commands/misc/lang');

module.exports = {
  name: 'lang_select',
  customId: 'lang_select',
  enabled: true,
  botPermissions: [],
  userPermissions: [],
  async action(client, interaction) {
    const [, ownerId] = String(interaction.customId).split(':');
    if (interaction.user.id !== ownerId) return interaction.reply({ content: 'This menu is not for you.', flags: MessageFlags.Ephemeral });
    const message = await languageCommand.change(client, ownerId, interaction.values[0]);
    await interaction.update({ components: [new (require('discord.js').ContainerBuilder)().setAccentColor(0x57f287).addTextDisplayComponents(new (require('discord.js').TextDisplayBuilder)().setContent(`# Language Settings\n\n${message}`))], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  },
};
