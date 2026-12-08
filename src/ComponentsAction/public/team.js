'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  UserSelectMenuBuilder,
  WebhookClient,
} = require('discord.js');
const { randomUUID } = require('node:crypto');
const {
  addMembers,
  changeLeader,
  changeXp,
  createTeam,
  deleteTeam,
  getTeam,
  listTeams,
  normalizeTeamName,
  recordPenalty,
  removeMember,
  renameTeam,
  teamRevision,
  updateFinancial,
} = require('../../core/teamManagement');
const { parseAmount } = require('../../core/formatters');
const { sendPanelFollowUp } = require('../../core/interactionResponses');
const { nameModal, financialModal } = require('../../core/teamModals');
const { validateTeamPanelMessage } = require('../../core/teamPanelValidation');
const {
  authorizationError,
  container,
  deleteTeamConfirmView,
  errorView,
  hasAdminRole,
  leaderboardView,
  memberPicker,
  teamManagementView,
  teamPicker,
  v2Edit,
  v2Reply,
  xpModeView,
} = require('../../core/teamViews');

const CONTEXT_TTL = 14 * 60_000;
const pendingCreations = new Map();
const pendingTeamModals = new Map();
const teamPanelSessions = new Map();
const pendingTeamDeletes = new Map();

function translateTeamError(error) {
  const message = String(error?.message || 'تعذر تنفيذ العملية. حاول مرة أخرى.');
  if (/already.*(member|belongs)|already.*team|موجود بالفعل|ينتمي بالفعل/i.test(message)) return 'أحد الأعضاء المختارين موجود بالفعل في هذا الفريق أو ينتمي لفريق آخر.';
  if (/full|at most three|ممتلئ|الحد الأقصى/i.test(message)) return 'الفريق ممتلئ. الحد الأقصى عضوين إضافيين مع القائد.';
  if (/must already be a member/i.test(message)) return 'يجب اختيار عضو حالي في الفريق ليصبح القائد.';
  if (/leader cannot be removed/i.test(message)) return 'لا يمكن إزالة قائد الفريق كعضو عادي.';
  if (/leader/i.test(message)) return 'لا يمكن إضافة القائد الحالي كعضو إضافي.';
  if (/does not exist|no longer exists|deleted/i.test(message)) return 'لم يعد هذا الفريق موجودًا. أعد فتح قائمة الفرق.';
  if (/name/i.test(message) && /exists|duplicate/i.test(message)) return 'يوجد فريق آخر بهذا الاسم بالفعل.';
  if (/Team Name is required/i.test(message)) return 'أدخل اسم الفريق.';
  if (/Team Name must be between/i.test(message)) return 'يجب أن يتراوح اسم الفريق بين حرفين و50 حرفًا.';
  if (/unsupported characters/i.test(message)) return 'يحتوي اسم الفريق على رموز غير مسموح بها.';
  if (/new leader must already be/i.test(message)) return 'يجب اختيار عضو حالي في الفريق ليصبح القائد.';
  if (/not a member of this team/i.test(message)) return 'العضو المحدد ليس ضمن هذا الفريق.';
  if (/XP cannot become negative/i.test(message)) return 'لا يمكن أن تصبح نقاط الفريق أقل من صفر.';
  if (/XP amount must be a positive number/i.test(message)) return 'أدخل عدد نقاط أكبر من صفر.';
  return message;
}

async function canManage(client, interaction) {
  if (hasAdminRole(interaction, client)) return true;
  if (!interaction.replied && !interaction.deferred) {
    await interaction.reply(v2Reply(errorView(authorizationError(client)), true));
  }
  return false;
}

function teamSessionFor(client, interaction) {
  const session = teamPanelSessions.get(interaction.message?.id);
  if (!session || session.expiresAt <= Date.now()) {
    if (session) teamPanelSessions.delete(interaction.message.id);
    return null;
  }
  if (session.ownerId !== interaction.user.id || session.guildId !== interaction.guildId || session.channelId !== interaction.channelId) return null;
  if (interaction.message?.author?.id !== client.user.id || !interaction.message.flags?.has?.(MessageFlags.IsComponentsV2)) return null;
  return session;
}

function saveTeamModalContext(client, interaction, teamNumber, kind) {
  const session = teamSessionFor(client, interaction);
  const acceptable = [`team:action:${Number(teamNumber)}`, `team:back:${Number(teamNumber)}`];
  if (kind.startsWith('xp-')) acceptable.push(`team:xp-add:${Number(teamNumber)}`, `team:xp-remove:${Number(teamNumber)}`);
  if (!session || !interaction.message?.id || !acceptable.some(id => hasCustomId(interaction.message.components, id))) {
    throw new Error('لوحة إدارة الفريق لم تعد متاحة. افتح قائمة إدارة الفريق وحاول مجددًا.');
  }
  const token = randomUUID().replace(/-/g, '');
  pendingTeamModals.set(token, {
    sessionId: session.id,
    actorId: interaction.user.id,
    guildId: session.guildId,
    channelId: session.channelId,
    messageId: session.messageId,
    applicationId: session.applicationId,
    webhookToken: session.webhookToken,
    teamNumber: Number(teamNumber),
    kind,
    expiresAt: Math.min(Date.now() + CONTEXT_TTL, session.expiresAt),
  });
  const timer = setTimeout(() => pendingTeamModals.delete(token), Math.max(1, pendingTeamModals.get(token).expiresAt - Date.now()));
  timer.unref?.();
  return token;
}

function hasCustomId(components, expectedId) {
  return components.some(component =>
    (component.customId ?? component.custom_id ?? component.data?.custom_id) === expectedId ||
    (Array.isArray(component.components) && hasCustomId(component.components, expectedId)));
}

function createDeleteContext(client, interaction, team) {
  const session = teamSessionFor(client, interaction);
  if (!session) throw new Error('The team management session is no longer available. Reopen the team list.');
  const token = randomUUID().replace(/-/g, '');
  const expiresAt = Math.min(Date.now() + 2 * 60_000, session.expiresAt);
  pendingTeamDeletes.set(token, {
    token,
    sessionId: session.id,
    actorId: interaction.user.id,
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    messageId: interaction.message.id,
    teamNumber: team.number,
    teamRevision: teamRevision(team),
    expiresAt,
    processing: false,
  });
  for (const [key, value] of pendingTeamDeletes) if (value.expiresAt <= Date.now()) pendingTeamDeletes.delete(key);
  const timer = setTimeout(() => pendingTeamDeletes.delete(token), Math.max(1, expiresAt - Date.now()));
  timer.unref?.();
  return token;
}

function validateDeleteContext(client, interaction, context, teamNumber, token) {
  if (!context || context.token !== token || context.expiresAt <= Date.now() || context.processing) return false;
  if (context.actorId !== interaction.user.id || context.guildId !== interaction.guildId || context.channelId !== interaction.channelId) return false;
  if (context.teamNumber !== teamNumber || context.messageId !== interaction.message?.id) return false;
  const session = teamPanelSessions.get(context.messageId);
  if (!session || session.id !== context.sessionId || session.ownerId !== interaction.user.id || session.expiresAt <= Date.now()) return false;
  return Boolean(teamSessionFor(client, interaction));
}

async function fetchTeamPanel(client, interaction, context) {
  if (interaction.guildId !== context.guildId || interaction.channelId !== context.channelId || interaction.user.id !== context.actorId) {
    throw new Error('هذه العملية تخص مسؤولًا أو خادمًا آخر.');
  }
  const session = teamPanelSessions.get(context.messageId);
  if (!session || session.id !== context.sessionId || session.expiresAt <= Date.now()) {
    throw new Error('انتهت صلاحية لوحة إدارة الفريق. افتح قائمة الفرق مجددًا.');
  }
  const webhook = new WebhookClient({ id: context.applicationId, token: context.webhookToken });
  const message = await webhook.fetchMessage(context.messageId);
  const validation = validateTeamPanelMessage(message, context, client.user.id);
  if (!validation.valid) {
    client.logger.warn('Team modal panel verification failed:', validation.checks);
    throw new Error('تعذر التحقق من لوحة الفريق الأصلية. أعد فتح قائمة الفرق.');
  }
  return { webhook, message };
}

async function submitTeamModal(client, interaction, kind, token) {
  if (!await canManage(client, interaction)) return;
  const context = pendingTeamModals.get(token);
  if (!context || context.expiresAt < Date.now() || context.actorId !== interaction.user.id || context.kind !== kind) {
    return interaction.reply(v2Reply(errorView('انتهت صلاحية هذا التعديل أو أنه لا يخصك. افتح لوحة إدارة الفرق من جديد.'), true));
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    if (kind === 'rename') {
      await renameTeam(client, context.teamNumber, interaction.fields.getTextInputValue('team_name'));
    } else if (kind === 'penalty') {
      await recordPenalty(client, context.teamNumber, interaction.fields.getTextInputValue('penalty_description'), interaction.user.id);
    } else {
      const valueText = interaction.fields.getTextInputValue('team_amount').trim();
      if (kind.startsWith('xp-')) {
        if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(valueText) || Number(valueText) <= 0) throw new Error('أدخل عدد نقاط موجبًا وصحيحًا.');
        await changeXp(client, context.teamNumber, Number(valueText), kind === 'xp-add' ? 'add' : 'remove');
      } else {
        const amount = parseAmount(valueText);
        await updateFinancial(client, context.teamNumber, kind, amount);
      }
    }

    const freshTeam = await getTeam(client, context.teamNumber);
    if (!freshTeam) throw new Error('لم يعد هذا الفريق موجودًا.');
    const panel = await fetchTeamPanel(client, interaction, context);
    await panel.webhook.editMessage(context.messageId, v2Edit(teamManagementView(freshTeam)));
    pendingTeamModals.delete(token);
    const label = kind === 'rename' ? 'تم تعديل اسم الفريق.' : kind === 'penalty' ? 'تم تسجيل المخالفة.' : kind.startsWith('xp-') ? 'تم تحديث نقاط الفريق.' : 'تم تحديث قيمة الفريق.';
    return interaction.editReply(v2Reply(container('تم التحديث', `الفريق #${freshTeam.number} — ${freshTeam.name}\n${label}`, 0x57f287), true));
  } catch (error) {
    client.logger.error('Team modal update failed:', error);
    return interaction.editReply(v2Reply(errorView(translateTeamError(error)), true));
  }
}

async function updateErrorView(client, interaction, error, teamNumber) {
  const current = await getTeam(client, teamNumber).catch(() => null);
  const view = current
    ? container(`الفريق #${current.number} — ${current.name}`, `⚠️ ${translateTeamError(error)}\n\nلم يتم تحديث البيانات.`, 0xed4245, [
      new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`team:back:${current.number}`).setLabel('العودة للفريق').setStyle(ButtonStyle.Secondary)),
    ])
    : errorView(translateTeamError(error));
  return interaction.editReply(v2Edit(view));
}

async function handleCreateName(client, interaction) {
  if (!await canManage(client, interaction)) return;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const name = normalizeTeamName(interaction.fields.getTextInputValue('team_name'));
    for (const [key, pending] of pendingCreations) if (pending.expiresAt <= Date.now()) pendingCreations.delete(key);
    const token = randomUUID().replace(/-/g, '');
    pendingCreations.set(token, { name, createdBy: interaction.user.id, expiresAt: Date.now() + CONTEXT_TTL });
    const timer = setTimeout(() => pendingCreations.delete(token), CONTEXT_TTL);
    timer.unref?.();
    const select = new UserSelectMenuBuilder().setCustomId(`team:create:leader:${token}`)
      .setPlaceholder('اختر قائد الفريق').setMinValues(1).setMaxValues(1);
    const response = await sendPanelFollowUp(interaction, v2Reply(container(
      `إنشاء فريق: ${name}`,
      'اختر عضوًا من الخادم ليكون قائد الفريق. سيتم تسجيلك بصفتك منشئ الفريق فقط.',
      0x5865f2,
      [new ActionRowBuilder().addComponents(select)]
    ), true), 'جارٍ تجهيز اختيار قائد الفريق.');
    return response;
  } catch (error) {
    client.logger.warn('Team creation name validation failed:', error);
    return interaction.editReply(v2Reply(errorView(translateTeamError(error)), true));
  }
}

async function handleCreateLeader(client, interaction, token) {
  if (!await canManage(client, interaction)) return;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const pending = pendingCreations.get(token);
  pendingCreations.delete(token);
  if (!pending || pending.expiresAt < Date.now() || pending.createdBy !== interaction.user.id) {
    return interaction.editReply(v2Reply(errorView('انتهت صلاحية إنشاء الفريق. ابدأ العملية من لوحة إدارة الفرق.'), true));
  }
  try {
    const team = await createTeam(client, { name: pending.name, leaderId: interaction.values?.[0], createdBy: interaction.user.id });
    return interaction.editReply(v2Reply(container(
      'تم إنشاء الفريق',
      `**الفريق:** #${team.number} — ${team.name}\n**القائد:** <@${team.leaderId}>\n**أنشأه:** <@${team.createdBy}>`,
      0x57f287
    ), true));
  } catch (error) {
    client.logger.error('Team creation failed:', error);
    return interaction.editReply(v2Reply(errorView(translateTeamError(error)), true));
  }
}

async function openEditPicker(client, interaction) {
  await interaction.deferUpdate();
  try {
    const teams = await listTeams(client);
    const panel = teams.length ? teamPicker(teams) : container('لا توجد فرق', 'أنشئ فريقًا أولًا لفتح واجهة الإدارة.', 0x95a5a6);
    const message = await interaction.followUp(v2Reply(panel, true));
    const session = {
      id: randomUUID(), messageId: message.id, ownerId: interaction.user.id,
      guildId: interaction.guildId, channelId: interaction.channelId,
      applicationId: client.application.id, webhookToken: interaction.token,
      expiresAt: Date.now() + CONTEXT_TTL,
    };
    teamPanelSessions.set(message.id, session);
    const timer = setTimeout(() => teamPanelSessions.delete(message.id), CONTEXT_TTL);
    timer.unref?.();
  } catch (error) {
    client.logger.error('Could not load teams for editing:', error);
    await interaction.followUp(v2Reply(errorView('تعذر تحميل الفرق الآن. حاول مرة أخرى.'), true));
  }
}

module.exports = {
  name: 'team',
  customId: 'team',
  enabled: true,
  botPermissions: [],
  userPermissions: [],

  async action(client, interaction) {
    const parts = String(interaction.customId || '').split(':');
    const action = parts[1];

    if (action === 'leaderboard-page') {
      const teams = await listTeams(client).catch(() => []);
      return interaction.update(v2Edit(leaderboardView(teams, Number(parts[2]) || 0)));
    }
    if (!await canManage(client, interaction)) return;

    if (action === 'create' && interaction.isButton()) return interaction.showModal(nameModal('team:create-name', 'إنشاء فريق'));
    if (action === 'create-name' && interaction.isModalSubmit()) return handleCreateName(client, interaction);
    if (action === 'create' && parts[2] === 'leader' && interaction.isUserSelectMenu()) return handleCreateLeader(client, interaction, parts[3]);
    if (action === 'edit' && interaction.isButton()) return openEditPicker(client, interaction);

    if (action === 'teams-page' && interaction.isButton()) {
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('هذه القائمة انتهت صلاحيتها. افتح إدارة الفرق من جديد.'), true));
      const teams = await listTeams(client).catch(() => []);
      const view = teams.length ? teamPicker(teams, Number(parts[2]) || 0) : container('لا توجد فرق', 'أنشئ فريقًا أولًا.', 0x95a5a6);
      return interaction.update(v2Edit(view));
    }
    if (action === 'select' && interaction.isStringSelectMenu()) {
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('هذه القائمة انتهت صلاحيتها. افتح إدارة الفرق من جديد.'), true));
      const team = await getTeam(client, Number(interaction.values[0])).catch(() => null);
      return interaction.update(v2Edit(team ? teamManagementView(team) : errorView('لم يعد هذا الفريق موجودًا. اختر فريقًا آخر.')));
    }

    if (action === 'action' && interaction.isStringSelectMenu()) {
      const teamNumber = Number(parts[2]);
      const selectedAction = interaction.values[0];
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('هذه لوحة إدارة منتهية أو لا تخصك.'), true));
      if (selectedAction === 'rename' || selectedAction === 'penalty' || ['money', 'laundering'].includes(selectedAction)) {
        try {
          const token = saveTeamModalContext(client, interaction, teamNumber, selectedAction);
          return interaction.showModal(selectedAction === 'rename'
            ? nameModal(`team:rename-submit:${token}`, 'تغيير اسم الفريق')
            : selectedAction === 'penalty'
              ? financialModal(`team:penalty-submit:${token}`, selectedAction)
              : financialModal(`team:finance-submit:${selectedAction}:${token}`, selectedAction));
        } catch (error) {
          return interaction.reply(v2Reply(errorView(translateTeamError(error)), true));
        }
      }
      if (selectedAction === 'xp') {
        const team = await getTeam(client, teamNumber).catch(() => null);
        if (!team) return interaction.update(v2Edit(errorView('لم يعد هذا الفريق موجودًا.')));
        return interaction.update(v2Edit(xpModeView(team)));
      }
      if (selectedAction === 'delete') {
        const team = await getTeam(client, teamNumber).catch(() => null);
        if (!team) return interaction.update(v2Edit(errorView('لم يعد هذا الفريق موجودًا.')));
        try {
          const token = createDeleteContext(client, interaction, team);
          return interaction.update(v2Edit(deleteTeamConfirmView(team, token)));
        } catch (error) {
          return interaction.reply(v2Reply(errorView(translateTeamError(error)), true));
        }
      }
      if (['add', 'remove', 'leader'].includes(selectedAction)) {
        const team = await getTeam(client, teamNumber).catch(() => null);
        if (!team) return interaction.update(v2Edit(errorView('لم يعد هذا الفريق موجودًا.')));
        return interaction.update(v2Edit(memberPicker(team, selectedAction)));
      }
    }

    if (['xp-add', 'xp-remove'].includes(action) && interaction.isButton()) {
      try {
        const token = saveTeamModalContext(client, interaction, Number(parts[2]), action);
        return interaction.showModal(financialModal(`team:finance-submit:${action}:${token}`, action));
      } catch (error) {
        return interaction.reply(v2Reply(errorView(translateTeamError(error)), true));
      }
    }

    if (action === 'back' && interaction.isButton()) {
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('هذه اللوحة انتهت صلاحيتها أو لا تخصك.'), true));
      const team = await getTeam(client, Number(parts[2])).catch(() => null);
      return interaction.update(v2Edit(team ? teamManagementView(team) : errorView('لم يعد هذا الفريق موجودًا.')));
    }

    if (action === 'delete-cancel' && interaction.isButton()) {
      const teamNumber = Number(parts[2]);
      const token = parts[3];
      const context = pendingTeamDeletes.get(token);
      if (!validateDeleteContext(client, interaction, context, teamNumber, token)) {
        return interaction.reply(v2Reply(errorView('انتهت صلاحية تأكيد الحذف أو لا يخصك.'), true));
      }
      pendingTeamDeletes.delete(token);
      const team = await getTeam(client, teamNumber).catch(() => null);
      return interaction.update(v2Edit(team ? teamManagementView(team) : teamPicker(await listTeams(client), 0, 'لم يعد هذا الفريق موجودًا.')));
    }

    if (action === 'delete-confirm' && interaction.isButton()) {
      const teamNumber = Number(parts[2]);
      const token = parts[3];
      const context = pendingTeamDeletes.get(token);
      if (!validateDeleteContext(client, interaction, context, teamNumber, token)) {
        return interaction.reply(v2Reply(errorView('انتهت صلاحية تأكيد الحذف أو لا يخصك.'), true));
      }
      context.processing = true;
      pendingTeamDeletes.delete(token);
      await interaction.deferUpdate();
      try {
        const removed = await deleteTeam(client, teamNumber, context.teamRevision);
        const teams = await listTeams(client);
        const view = teams.length ? teamPicker(teams, 0, `تم حذف الفريق #${removed.number} — ${removed.name}.`) : container('لا توجد فرق', `تم حذف الفريق #${removed.number} — ${removed.name}. أنشئ فريقًا جديدًا للمتابعة.`, 0x95a5a6);
        return interaction.editReply(v2Edit(view));
      } catch (error) {
        client.logger.error(`Team #${teamNumber} deletion failed (actor=${interaction.user.id}):`, error);
        const latest = await getTeam(client, teamNumber).catch(() => null);
        if (!latest) {
          const teams = await listTeams(client).catch(() => []);
          return interaction.editReply(v2Edit(teams.length ? teamPicker(teams) : container('لا توجد فرق', 'أنشئ فريقًا جديدًا للمتابعة.', 0x95a5a6)));
        }
        return interaction.editReply(v2Edit(container(`الفريق #${latest.number} — ${latest.name}`, `${translateTeamError(error)}\n\nلم يتم حذف الفريق.`, 0xed4245, [
          new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`team:back:${latest.number}`).setLabel('العودة للفريق').setStyle(ButtonStyle.Secondary)),
        ])));
      }
    }

    if (action === 'add' && interaction.isUserSelectMenu()) {
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('هذه اللوحة انتهت صلاحيتها أو لا تخصك.'), true));
      const teamNumber = Number(parts[2]);
      await interaction.deferUpdate();
      try {
        await addMembers(client, teamNumber, interaction.values || []);
        const fresh = await getTeam(client, teamNumber);
        return interaction.editReply(v2Edit(fresh ? teamManagementView(fresh) : errorView('لم يعد هذا الفريق موجودًا.')));
      } catch (error) {
        client.logger.warn('Team member addition failed:', error.message);
        return updateErrorView(client, interaction, error, teamNumber);
      }
    }

    if (['remove', 'leader'].includes(action) && interaction.isStringSelectMenu()) {
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('هذه اللوحة انتهت صلاحيتها أو لا تخصك.'), true));
      const teamNumber = Number(parts[2]);
      const memberId = interaction.values?.[0];
      await interaction.deferUpdate();
      try {
        const fresh = action === 'remove'
          ? await removeMember(client, teamNumber, memberId)
          : await changeLeader(client, teamNumber, memberId);
        return interaction.editReply(v2Edit(teamManagementView(fresh)));
      } catch (error) {
        client.logger.warn(`Team ${action} action failed:`, error.message);
        return updateErrorView(client, interaction, error, teamNumber);
      }
    }

    if (action === 'rename-submit' && interaction.isModalSubmit()) return submitTeamModal(client, interaction, 'rename', parts[2]);
    if (action === 'finance-submit' && interaction.isModalSubmit()) return submitTeamModal(client, interaction, parts[2], parts[3]);
    if (action === 'penalty-submit' && interaction.isModalSubmit()) return submitTeamModal(client, interaction, 'penalty', parts[2]);

    if (!interaction.replied && !interaction.deferred) {
      return interaction.reply(v2Reply(errorView('هذا الخيار غير صالح أو انتهت صلاحيته. افتح لوحة إدارة الفرق وحاول مجددًا.'), true));
    }
  },
};

