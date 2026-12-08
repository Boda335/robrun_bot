'use strict';

const { randomUUID } = require('node:crypto');
const { ApplicationCommandOptionType, ApplicationCommandType, MessageFlags } = require('discord.js');
const { container, v2Reply } = require('../../core/memberServicesViews');
const { hasAdminRole } = require('../../core/teamViews');
const { getPendingPanelSessions, prioritizedPendingRequests } = require('../../core/memberServices');
const { sellReviewPanel } = require('../../core/memberServicesViews');
const { sendPanelFollowUp } = require('../../core/interactionResponses');

module.exports = {
  name: 'sell',
  description: 'مراجعة طلبات البيع المعلقة',
  cooldown: 2,
  category: 'misc',
  botPermissions: ['SendMessages'],
  userPermissions: [],
  type: ApplicationCommandType.ChatInput,
  options: [{ type: ApplicationCommandOptionType.Subcommand, name: 'panel', description: 'فتح لوحة مراجعة طلبات البيع' }],
  command: { enabled: false, aliases: [] },
  slashCommand: { enabled: true, ephemeral: true },

  async interactionExecute(client, interaction) {
    const trace = stage => client.logger.info(`[interaction-trace] /sell ${stage} (interaction=${interaction.id})`);
    trace('received');
    const subcommand = interaction.options.getSubcommand(false);
    if (subcommand !== 'panel') {
      trace(`unsupported subcommand: ${subcommand || 'missing'}`);
      return interaction.reply(v2Reply(container('طلبات البيع', 'استخدم `/sell panel` لفتح لوحة مراجعة الطلبات.', 0xed4245), true));
    }
    if (!hasAdminRole(interaction, client)) {
      trace('permission validation failed: administrator role missing');
      return interaction.reply(v2Reply(container('طلبات البيع', 'تحتاج إلى رتبة الإدارة المحددة لمراجعة الطلبات.', 0xed4245), true));
    }
    const configuredGuild = String(client.config.MEMBER_SERVICES_GUILD_ID || '').trim();
    if (!/^\d{15,25}$/.test(configuredGuild)) {
      trace('permission/context validation failed: member services guild is not configured');
      return interaction.reply(v2Reply(container('طلبات البيع', 'يجب ضبط MEMBER_SERVICES_GUILD_ID قبل فتح لوحة المراجعة.', 0xed4245), true));
    }
    if (!interaction.inGuild() || interaction.guildId !== configuredGuild) {
      trace('permission/context validation failed: wrong guild');
      return interaction.reply(v2Reply(container('طلبات البيع', 'افتح هذه اللوحة في خادم خدمات الأعضاء المحدد.', 0xed4245), true));
    }
    trace('permission validation completed');
    try {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      trace('interaction acknowledged with deferReply');
      const { requests, ranks } = await prioritizedPendingRequests(client);
      trace(`database operation completed (${requests.length} pending requests)`);
      const pageRequests = requests.slice(0, 5);
      const selectedIds = new Set();
      const panel = sellReviewPanel(pageRequests, 0, requests.length, selectedIds, ranks);
      trace('panel construction completed');
      const message = await sendPanelFollowUp(interaction, v2Reply(panel, true), 'جارٍ تجهيز لوحة مراجعة طلبات البيع.');
      trace(`panel follow-up sent (message=${message?.id || 'unknown'})`);
      if (
        !message?.id ||
        message.channelId !== interaction.channelId ||
        message.author?.id !== client.user.id ||
        (message.guildId && message.guildId !== interaction.guildId)
      ) {
        throw new Error('The original selling review response could not be verified.');
      }
      const sessions = getPendingPanelSessions();
      const now = Date.now();
      for (const [id, old] of sessions) if (old.expiresAt <= now) sessions.delete(id);
      while (sessions.size >= 500) sessions.delete(sessions.keys().next().value);
      const configuredTtl = Number(client.config.SELL_PANEL_SESSION_TTL_MS);
      const ttl = Number.isFinite(configuredTtl) ? Math.max(60_000, Math.min(configuredTtl, 14 * 60_000)) : 14 * 60_000;
      sessions.set(message.id, {
        id: randomUUID(),
        messageId: message.id,
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        ownerId: interaction.user.id,
        applicationId: client.application.id,
        webhookToken: interaction.token,
        selections: selectedIds,
        page: 0,
        expiresAt: now + ttl,
      });
      const timer = setTimeout(() => sessions.delete(message.id), ttl);
      timer.unref?.();
    } catch (error) {
      client.logger.error(`[interaction-trace] /sell failed (interaction=${interaction.id}):`, error);
      return interaction.editReply(v2Reply(container('طلبات البيع', 'تعذر تحميل الطلبات المعلقة. حاول مرة أخرى.', 0xed4245), true));
    }
  },
};
