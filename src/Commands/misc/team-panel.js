'use strict';

const { teamPanel, v2Reply } = require('../../core/teamViews');
const { sendPanelFollowUp } = require('../../core/interactionResponses');

module.exports = {
  name: 'team-panel',
  description: 'Post the Team Management panel',
  cooldown: 3,
  category: 'misc',
  botPermissions: ['SendMessages'],
  userPermissions: [],
  options: [],
  command: { enabled: false, aliases: [] },
  slashCommand: { enabled: true, ephemeral: false },

  async interactionExecute(_client, interaction) {
    await interaction.deferReply();
    await sendPanelFollowUp(interaction, v2Reply(teamPanel()), 'Preparing the Team Management panel.').then(() => interaction.deleteReply().catch(() => {}));
  },
};
