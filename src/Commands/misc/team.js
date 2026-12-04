'use strict';

const { ApplicationCommandOptionType, ApplicationCommandType } = require('discord.js');
const { listTeams } = require('../../core/teamManagement');
const { container, leaderboardView, v2Reply } = require('../../core/teamViews');
const { sendPanelFollowUp } = require('../../core/interactionResponses');

module.exports = {
  name: 'team',
  description: 'View the team XP leaderboard',
  cooldown: 2,
  category: 'misc',
  botPermissions: ['SendMessages'],
  userPermissions: [],
  type: ApplicationCommandType.ChatInput,
  options: [
    { type: ApplicationCommandOptionType.Subcommand, name: 'leaderboard', description: 'Rank teams by XP' },
  ],
  command: { enabled: false, aliases: [] },
  slashCommand: { enabled: true, ephemeral: false },

  async interactionExecute(client, interaction) {
    const trace = stage => client.logger.info(`[interaction-trace] /team ${stage} (interaction=${interaction.id})`);
    trace('received; dispatcher permission validation passed');
    await interaction.deferReply();
    trace('interaction acknowledged with deferReply');
    try {
      const teams = await listTeams(client);
      trace(`database operation completed (${teams.length} teams)`);
      const panel = leaderboardView(teams);
      trace('leaderboard panel construction completed');
      const message = await sendPanelFollowUp(interaction, v2Reply(panel), 'Preparing the team leaderboard.');
      trace(`leaderboard follow-up sent (message=${message.id})`);
    } catch (error) {
      client.logger.error(`[interaction-trace] /team leaderboard failed (interaction=${interaction.id}):`, error);
      return interaction.editReply(v2Reply(container('Team XP Leaderboard', 'Could not load the leaderboard. Please try again later.', 0xed4245), true));
    }
  },
};
