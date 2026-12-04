'use strict';

const { ContainerBuilder, MessageFlags, TextDisplayBuilder } = require('discord.js');

module.exports = {
  name: 'lang',
  customId: 'lang_select',
  enabled: true,
  botPermissions: [],
  userPermissions: [],

  async action(_client, interaction) {
    const notice = new ContainerBuilder().setAccentColor(0x5865f2)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(
        '# Interface Language\n\nRobRun currently uses English throughout. House interfaces are bilingual in English and Arabic.'
      ));
    await interaction.update({ components: [notice], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  },
};
