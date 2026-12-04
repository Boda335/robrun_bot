'use strict';

const { ApplicationCommandOptionType, ApplicationCommandType } = require('discord.js');
const { getTeam, listTeams } = require('../../core/teamManagement');
const { container, leaderboardView, v2Reply } = require('../../core/teamViews');
const { formatAmount } = require('../../core/formatters');
const { sendPanelFollowUp } = require('../../core/interactionResponses');

const numberOption = {
  name: 'team',
  description: 'رقم الفريق',
  type: ApplicationCommandOptionType.Integer,
  required: true,
  autocomplete: true,
  min_value: 1,
};

module.exports = {
  name: 'team',
  description: 'عرض معلومات الفرق ولوحة الصدارة',
  cooldown: 2,
  category: 'misc',
  botPermissions: ['SendMessages'],
  userPermissions: [],
  type: ApplicationCommandType.ChatInput,
  options: [
    { type: ApplicationCommandOptionType.Subcommand, name: 'info', description: 'عرض معلومات فريق', options: [{ ...numberOption }] },
    { type: ApplicationCommandOptionType.Subcommand, name: 'leaderboard', description: 'عرض ترتيب الفرق حسب النقاط' },
  ],
  command: { enabled: false, aliases: [] },
  slashCommand: { enabled: true, ephemeral: false },

  async interactionExecute(client, interaction) {
    const trace = stage => client.logger.info(`[interaction-trace] /team ${stage} (interaction=${interaction.id})`);
    trace('received; dispatcher permission validation passed');
    const subcommand = interaction.options.getSubcommand();
    trace(`subcommand routed: ${subcommand}`);
    await interaction.deferReply();
    trace('interaction acknowledged with deferReply');
    try {
      if (subcommand === 'leaderboard') {
        const teams = await listTeams(client);
        trace(`database operation completed (${teams.length} teams)`);
        const panel = leaderboardView(teams);
        trace('leaderboard panel construction completed');
        const message = await sendPanelFollowUp(interaction, v2Reply(panel), 'جارٍ تجهيز لوحة صدارة الفرق.');
        trace(`leaderboard follow-up sent (message=${message.id})`);
        return;
      }

      const team = await getTeam(client, interaction.options.getInteger('team', true));
      if (!team) {
        return interaction.editReply(v2Reply(container('الفريق غير موجود', 'تحقق من رقم الفريق ثم حاول مرة أخرى.', 0xed4245), true));
      }
      const timestamp = Number.isNaN(team.createdAt.getTime()) ? 'غير معروف' : `<t:${Math.floor(team.createdAt.getTime() / 1000)}:F>`;
      const violations = (team.penaltyHistory || []).map(item => `- ${item.description}`);
      const details = [
        `**رقم الفريق:** ${team.number}`,
        `**اسم الفريق:** ${team.name}`,
        `**القائد:** <@${team.leaderId}>`,
        `**الأعضاء الإضافيون:** ${team.members.length ? team.members.map(id => `<@${id}>`).join('، ') : 'لا يوجد'}`,
        `**إجمالي الأعضاء:** ${team.members.length + 1}`,
        `**الأموال:** ${formatAmount(team.money)}`,
        `**غسيل الأموال:** ${formatAmount(team.laundering)}`,
        `**النقاط:** ${formatAmount(team.xp)}`,
        `**تاريخ الإنشاء:** ${timestamp}`,
        `**المخالفات المسجلة:**\n${violations.length ? violations.join('\n') : 'لا توجد مخالفات مسجلة.'}`,
      ].join('\n');
      await sendPanelFollowUp(interaction, v2Reply(container(`الفريق #${team.number} — ${team.name}`, details)), 'جارٍ تجهيز معلومات الفريق.');
      return;
    } catch (error) {
      client.logger.error(`[interaction-trace] /team ${subcommand} failed (interaction=${interaction.id}):`, error);
      if (subcommand === 'leaderboard') {
        return interaction.editReply(v2Reply(container('لوحة صدارة الفرق', 'تعذر تحميل لوحة الصدارة الآن. حاول مرة أخرى لاحقًا.', 0xed4245), true));
      }
      return interaction.editReply(v2Reply(container('معلومات الفريق', 'تعذر تحميل البيانات الآن. حاول مرة أخرى لاحقًا.', 0xed4245), true));
    }
  },

  async autocompleteExecute(client, interaction) {
    try {
      const focused = interaction.options.getFocused(true);
      if (focused.name !== 'team') return interaction.respond([]);
      const query = String(focused.value || '').toLowerCase();
      const teams = await listTeams(client);
      const choices = teams
        .filter(team => !query || String(team.number).startsWith(query) || team.name.toLowerCase().includes(query))
        .slice(0, 25)
        .map(team => ({ name: `#${team.number} ${team.name}`.slice(0, 100), value: team.number }));
      return interaction.respond(choices);
    } catch (error) {
      client.logger.error('تعذر إكمال اختيار الفريق:', error);
      return interaction.respond([]);
    }
  },
};
