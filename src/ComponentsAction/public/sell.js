'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  WebhookClient,
} = require('discord.js');
const { container, sellReviewPanel, v2Edit, v2Reply } = require('../../core/memberServicesViews');
const { formatAmount, parseScheduledTime } = require('../../core/formatters');
const { hasAdminRole } = require('../../core/teamViews');
const {
  finalizeSellRequests,
  getPendingPanelSession,
  getPendingPanelSessions,
  getSellModalContexts,
  getState,
  prioritizedPendingRequests,
} = require('../../core/memberServices');

const TIME_CONTEXT_TTL = 10 * 60_000;

function authorizationFailure(client) {
  const roleId = String(client.config?.TEAM_ADMIN_ROLE_ID || '').trim();
  return /^\d{15,25}$/.test(roleId)
    ? 'تحتاج إلى رتبة الإدارة المحددة لإدارة طلبات البيع.'
    : 'إدارة البيع غير مُعدّة. اضبط TEAM_ADMIN_ROLE_ID.';
}

function getPanelSession(client, interaction) {
  const sessions = getPendingPanelSessions();
  const session = sessions.get(interaction.message?.id);
  if (!session || session.expiresAt <= Date.now()) {
    if (session) sessions.delete(interaction.message.id);
    return null;
  }
  if (interaction.user.id !== session.ownerId || interaction.guildId !== session.guildId || interaction.channelId !== session.channelId) return null;
  if (interaction.message?.author?.id !== client.user?.id) return null;
  return session;
}

async function refreshPanel(client, interaction, session) {
  const { requests, ranks } = await prioritizedPendingRequests(client);
  const pendingIds = new Set(requests.map(request => request.id));
  session.selections = new Set([...session.selections].filter(id => pendingIds.has(id)));
  const pageCount = Math.max(1, Math.ceil(requests.length / 5));
  session.page = Math.max(0, Math.min(session.page, pageCount - 1));
  const page = requests.slice(session.page * 5, session.page * 5 + 5);
  return interaction.editReply(v2Edit(sellReviewPanel(page, session.page, requests.length, session.selections, ranks)));
}

function formatAcceptedLine(request, index) {
  const team = request.team ? ` — الفريق ${request.team.name} (#${request.team.number}، الترتيب ${request.team.rank})` : ' — بدون فريق';
  return `${index + 1}. <@${request.userId}>${team} — المبلغ المطلوب: **${formatAmount(request.amount)}**`;
}

async function sendSellingAnnouncement(client, session) {
  const channelId = String(client.config?.SELL_ANNOUNCEMENTS_CHANNEL_ID || '').trim();
  if (!/^\d{15,25}$/.test(channelId)) throw new Error('لم يتم ضبط قناة إعلانات البيع.');
  const channel = await client.channels.fetch(channelId);
  const expectedGuild = String(client.config?.MEMBER_SERVICES_GUILD_ID || session.guildId);
  if (!channel?.isTextBased?.() || channel.guildId !== expectedGuild || typeof channel.send !== 'function') {
    throw new Error('قناة إعلانات البيع المحددة غير متاحة.');
  }

  for (let start = 0; start < session.requests.length; start += 15) {
    const entries = session.requests.slice(start, start + 15);
    const lines = entries.map((request, index) => formatAcceptedLine(request, start + index));
    const timeText = `<t:${session.sellingSchedule.unixSeconds}:F> · <t:${session.sellingSchedule.unixSeconds}:R>`;
    const text = `# جلسة بيع\n\n**الموعد:** ${timeText}\n\n**الأعضاء المقبولون:**\n${lines.join('\n')}`;
    const builder = container('جلسة بيع', `**الموعد:** ${timeText}\n\n**الأعضاء المقبولون:**\n${lines.join('\n')}`, 0x2ecc71);
    if (text.length > 5500) throw new Error('تجاوز جزء من إعلان البيع الحد المسموح به في Discord.');
    await channel.send({
      components: [builder],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [], users: entries.map(request => request.userId), repliedUser: false },
    });
  }
}

function dmPayload(request, sellingTime) {
  return {
    components: [container(
      'تم قبول طلب البيع',
      `تم قبول طلب البيع الخاص بك.\n\n**موعد البيع:** <t:${sellingTime.unixSeconds}:F> · <t:${sellingTime.unixSeconds}:R>\n**المبلغ المطلوب:** ${formatAmount(request.amount)}`,
      0x2ecc71
    )],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [], users: [request.userId], repliedUser: false },
  };
}

function startDeliveries(client, session) {
  // The public announcement and the queued DMs are independent after the
  // acceptance transaction has committed.
  void sendSellingAnnouncement(client, session).catch(error => {
    client.logger.error('Selling announcement delivery failed:', error.message);
  });
  // The queue payload includes the session's agreed time and requested amount.
  void (async () => {
    const delay = Number(client.config?.MEMBER_DM_DELAY_MS);
    const wait = Math.max(250, Math.min(Number.isFinite(delay) ? delay : 1000, 30_000));
    let sent = 0;
    let failed = 0;
    for (const request of session.requests) {
      try {
        const user = await client.users.fetch(request.userId);
        if (!user.bot) {
          await user.send(dmPayload(request, session.sellingSchedule));
          sent++;
        }
      } catch (error) {
        failed++;
        if (error?.code !== 50007) client.logger.warn(`Selling acceptance DM failed for one recipient (${error?.code || 'unknown'}).`);
      }
      if (request !== session.requests[session.requests.length - 1]) await new Promise(resolve => setTimeout(resolve, wait));
    }
    client.logger.info(`Selling acceptance DM queue finished: ${sent} sent, ${failed} failed.`);
  })().catch(error => client.logger.error('Selling acceptance DM queue failed:', error.message));
}

function timeModal(customId) {
  const input = new TextInputBuilder()
    .setCustomId('selling_time')
    .setLabel('موعد البيع (مثل 20:30 أو 2h)')
    .setPlaceholder('20:30 أو 2h')
    .setStyle(TextInputStyle.Short)
    .setMinLength(2)
    .setMaxLength(16)
    .setRequired(true);
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle('تحديد موعد البيع')
    .addComponents(new ActionRowBuilder().addComponents(input));
}

async function handleTimeSubmit(client, interaction, token) {
  if (!hasAdminRole(interaction, client)) {
    return interaction.reply(v2Reply(container('طلبات البيع', authorizationFailure(client), 0xed4245), true));
  }
  const contexts = getSellModalContexts();
  const context = contexts.get(token);
  if (!context || context.expiresAt < Date.now() || context.ownerId !== interaction.user.id || context.guildId !== interaction.guildId) {
    return interaction.reply(v2Reply(container('طلبات البيع', 'انتهت صلاحية جلسة البيع أو لا تخص حسابك. افتح `/sell panel` وابدأ مجددًا.', 0xed4245), true));
  }
  const session = getPendingPanelSession(context.sessionId);
  if (!session || session.messageId !== context.panelMessageId || session.ownerId !== interaction.user.id || session.expiresAt <= Date.now()) {
    return interaction.reply(v2Reply(container('طلبات البيع', 'انتهت صلاحية لوحة المراجعة. افتح `/sell panel` لبدء جلسة جديدة.', 0xed4245), true));
  }
  if (interaction.channelId !== session.channelId || interaction.guildId !== session.guildId) {
    return interaction.reply(v2Reply(container('طلبات البيع', 'تم إرسال هذه النافذة خارج سياق الخادم الأصلي.', 0xed4245), true));
  }

  let sellingSchedule;
  try { sellingSchedule = parseScheduledTime(interaction.fields.getTextInputValue('selling_time'), Date.now(), client.config?.SERVER_TIMEZONE || 'Africa/Cairo'); }
  catch (error) { return interaction.reply(v2Reply(container('موعد غير صالح', error.message, 0xed4245), true)); }

  if (context.processing || session.finalizing) {
    return interaction.reply(v2Reply(container('جلسة البيع', 'يجري إنهاء هذه الجلسة بالفعل. انتظر حتى يكتمل الإجراء الحالي.', 0xf1c40f), true));
  }
  context.processing = true;
  session.finalizing = true;
  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  } catch (error) {
    context.processing = false;
    session.finalizing = false;
    throw error;
  }

  let accepted;
  try {
    // The modal carries a unique server-generated session ID and a snapshot of
    // the selected request IDs. Finalization uses this state directly; it does
    // not need to fetch an ephemeral message or use its interaction token.
    accepted = await finalizeSellRequests(client, context.selectedRequestIds, sellingSchedule, interaction.user.id);
    accepted.sellingSchedule = sellingSchedule;
  } catch (error) {
    context.processing = false;
    session.finalizing = false;
    client.logger.warn('Selling finalization rejected:', error.message);
    return interaction.editReply(v2Reply(container('لم يتم إنهاء جلسة البيع', error.message || 'تعذر قبول الطلبات. حدّث لوحة المراجعة وحاول مجددًا.', 0xed4245), true));
  }

  contexts.delete(token);
  getPendingPanelSessions().delete(session.messageId);
  try {
    // @original is tied to the verified command interaction stored when this
    // session was created. Its webhook token is used only to refresh the UI;
    // token expiry can no longer block a committed selling session.
    const webhook = new WebhookClient({ id: session.applicationId, token: session.webhookToken });
    const updatedPanel = await webhook.editMessage(session.messageId, v2Edit(container(
      'تم إنهاء جلسة البيع',
      `تم قبول ${accepted.requests.length} طلب. موعد البيع: <t:${sellingSchedule.unixSeconds}:F>. أُغلقت لوحة المراجعة.`,
      0x57f287
    )));
    if (
      updatedPanel?.id !== session.messageId ||
      updatedPanel?.channelId !== session.channelId ||
      updatedPanel?.author?.id !== client.user.id ||
      (updatedPanel?.guildId && updatedPanel.guildId !== session.guildId)
    ) {
      throw new Error('تعذر التحقق من رسالة لوحة المراجعة الأصلية.');
    }
  } catch (error) {
    client.logger.warn('تعذر إغلاق لوحة مراجعة البيع الأصلية:', error.message);
  }
  await interaction.editReply(v2Reply(container(
    'تم إنهاء جلسة البيع',
    `تم قبول ${accepted.requests.length} طلب وإزالته من قائمة الانتظار. موعد البيع: <t:${sellingSchedule.unixSeconds}:F>.`,
    0x57f287
  ), true)).catch(error => client.logger.warn('تعذر إرسال تأكيد إنهاء جلسة البيع:', error.message));
  startDeliveries(client, accepted);
}

module.exports = {
  name: 'sell',
  customId: 'sell',
  enabled: true,
  botPermissions: [],
  userPermissions: [],

  async action(client, interaction) {
    const parts = String(interaction.customId || '').split(':');
    const action = parts[1];

    if (action === 'time' && interaction.isModalSubmit()) return handleTimeSubmit(client, interaction, parts[2]);
    if (!interaction.inGuild?.() || !hasAdminRole(interaction, client)) {
      return interaction.reply(v2Reply(container('طلبات البيع', authorizationFailure(client), 0xed4245), true));
    }

    const session = getPanelSession(client, interaction);
    if (!session) {
      return interaction.reply(v2Reply(container('طلبات البيع', 'انتهت صلاحية هذه اللوحة أو تغيرت أو لا تخص حسابك. افتح `/sell panel` للمتابعة.', 0xed4245), true));
    }

    if (action === 'send' && interaction.isButton()) {
      if (!session.selections.size) {
        return interaction.reply(v2Reply(container('طلبات البيع', 'حدد طلبًا واحدًا على الأقل وهو ما يزال قيد الانتظار.', 0xed4245), true));
      }
      const state = await getState(client).catch(() => null);
      const pendingIds = new Set((state?.pending || []).filter(request => request.status === 'pending').map(request => request.id));
      session.selections = new Set([...session.selections].filter(id => pendingIds.has(id)));
      if (!session.selections.size) {
        await interaction.deferUpdate();
        return refreshPanel(client, interaction, session);
      }
      const token = require('node:crypto').randomUUID().replace(/-/g, '');
      const contexts = getSellModalContexts();
      for (const [key, value] of contexts) if (value.expiresAt <= Date.now()) contexts.delete(key);
      contexts.set(token, {
        sessionId: session.id,
        panelMessageId: session.messageId,
        ownerId: session.ownerId,
        guildId: session.guildId,
        channelId: session.channelId,
        selectedRequestIds: [...session.selections],
        processing: false,
        expiresAt: Math.min(Date.now() + TIME_CONTEXT_TTL, session.expiresAt),
      });
      const timer = setTimeout(() => contexts.delete(token), Math.max(1, contexts.get(token).expiresAt - Date.now()));
      timer.unref?.();
      return interaction.showModal(timeModal(`sell:time:${token}`));
    }

    if ((action === 'page' && interaction.isButton()) || (action === 'toggle' && interaction.isButton())) {
      await interaction.deferUpdate();
      if (action === 'page') {
        session.page = Number(parts[3]);
      } else {
        const requestId = parts[2];
        const state = await getState(client);
        const current = state.pending.find(request => request.id === requestId && request.status === 'pending');
        if (!current) {
          return refreshPanel(client, interaction, session);
        }
        if (session.selections.has(requestId)) session.selections.delete(requestId);
        else session.selections.add(requestId);
      }
      return refreshPanel(client, interaction, session);
    }

    if (!interaction.replied && !interaction.deferred) {
      return interaction.reply(v2Reply(container('طلبات البيع', 'لم يعد هذا الزر صالحًا. افتح `/sell panel` مجددًا.', 0xed4245), true));
    }
  },
};
