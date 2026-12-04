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
  getTeam,
  listTeams,
  normalizeTeamName,
  recordPenalty,
  markPenaltyPaid,
  removeMember,
  renameTeam,
  updateFinancial,
} = require('../../core/teamManagement');
const { formatAmount, parseAmount } = require('../../core/formatters');
const { sendPanelFollowUp } = require('../../core/interactionResponses');
const { nameModal, financialModal } = require('../../core/teamModals');
const { validateTeamPanelMessage } = require('../../core/teamPanelValidation');
const {
  authorizationError,
  container,
  errorView,
  hasAdminRole,
  leaderboardView,
  memberPicker,
  penaltyConfirmView,
  penaltyHistoryView,
  penaltyManagementView,
  teamManagementView,
  teamPicker,
  v2Edit,
  v2Reply,
  xpModeView,
  resolveNames
} = require('../../core/teamViews');
const { notifyTeamLeaderOfPenalty } = require('../../core/teamPenalties');

const CONTEXT_TTL = 14 * 60_000;
const pendingCreations = new Map();
const pendingTeamModals = new Map();
const teamPanelSessions = new Map();

function translateTeamError(error) {
  const message = String(error?.message || 'The operation could not be completed. Please try again.');
  if (/already.*(member|belongs)|already.*team|duplicate/i.test(message)) return 'A selected user is already in this team or belongs to another team.';
  if (/full|at most three/i.test(message)) return 'This team is full. A team can have at most two additional members.';
  if (/must already be a member/i.test(message)) return 'Choose a current team member as the new leader.';
  if (/leader cannot be removed/i.test(message)) return 'The team leader cannot be removed as a regular member.';
  if (/leader/i.test(message)) return 'The current leader cannot be added as an additional member.';
  if (/does not exist|no longer exists|deleted/i.test(message)) return 'This team no longer exists. Reopen the team list.';
  if (/name/i.test(message) && /exists|duplicate/i.test(message)) return 'Another team already uses that name.';
  if (/Team Name is required/i.test(message)) return 'Enter a team name.';
  if (/Team Name must be between/i.test(message)) return 'Team names must be between 2 and 50 characters.';
  if (/unsupported characters/i.test(message)) return 'The team name contains unsupported characters.';
  if (/not a member of this team/i.test(message)) return 'The selected user is not a member of this team.';
  if (/XP cannot become negative/i.test(message)) return 'Team XP cannot be less than zero.';
  if (/XP amount must be a positive number/i.test(message)) return 'Enter a positive XP amount.';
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
    throw new Error('The team management panel is no longer available. Reopen the team list and try again.');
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

async function fetchTeamPanel(client, interaction, context) {
  if (interaction.guildId !== context.guildId || interaction.channelId !== context.channelId || interaction.user.id !== context.actorId) {
    throw new Error('This action belongs to a different administrator or server.');
  }
  const session = teamPanelSessions.get(context.messageId);
  if (!session || session.id !== context.sessionId || session.expiresAt <= Date.now()) {
    throw new Error('The team management session expired. Reopen the team list.');
  }
  const webhook = new WebhookClient({ id: context.applicationId, token: context.webhookToken });
  const message = await webhook.fetchMessage(context.messageId);
  const validation = validateTeamPanelMessage(message, context, client.user.id);
  if (!validation.valid) {
    client.logger.warn('Team modal panel verification failed:', validation.checks);
    throw new Error('Could not verify the original team panel. Reopen the team list.');
  }
  return { webhook, message };
}

async function submitTeamModal(client, interaction, kind, token) {
  if (!await canManage(client, interaction)) return;
  const context = pendingTeamModals.get(token);
  if (!context || context.expiresAt < Date.now() || context.actorId !== interaction.user.id || context.kind !== kind) {
    return interaction.reply(v2Reply(errorView('This edit expired or does not belong to you. Reopen team management.'), true));
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  let penaltyNotificationFailed = false;
  try {
    if (kind === 'rename') {
      await renameTeam(client, context.teamNumber, interaction.fields.getTextInputValue('team_name'));
    } else if (kind === 'penalty') {
      const amount = parseAmount(interaction.fields.getTextInputValue('penalty_fine_amount'));
      const issued = await recordPenalty(client, context.teamNumber, interaction.fields.getTextInputValue('penalty_description'), amount, interaction.user.id);
      try { await notifyTeamLeaderOfPenalty(client, issued.team, issued.penalty); }
      catch (error) {
        penaltyNotificationFailed = true;
        client.logger.error('Could not notify the team leader about a new penalty:', error);
      }
    } else {
      const valueText = interaction.fields.getTextInputValue('team_amount').trim();
      if (kind.startsWith('xp-')) {
        if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(valueText) || Number(valueText) <= 0) throw new Error('Enter a valid positive XP amount.');
        await changeXp(client, context.teamNumber, Number(valueText), kind === 'xp-add' ? 'add' : 'remove');
      } else {
        const amount = parseAmount(valueText);
        await updateFinancial(client, context.teamNumber, kind, amount);
      }
    }

    const freshTeam = await getTeam(client, context.teamNumber);
    if (!freshTeam) throw new Error('This team no longer exists.');
    const panel = await fetchTeamPanel(client, interaction, context);
    await panel.webhook.editMessage(context.messageId, v2Edit(teamManagementView(freshTeam)));
    pendingTeamModals.delete(token);
    const label = kind === 'rename' ? 'The team name was updated.' : kind === 'penalty' ? penaltyNotificationFailed ? 'The penalty was recorded, but the leader notification could not be delivered.' : 'The penalty was recorded and the leader was notified.' : kind.startsWith('xp-') ? 'Team XP was updated.' : 'The team value was updated.';
    return interaction.editReply(v2Reply(container('Update Complete', `Team #${freshTeam.number} — ${freshTeam.name}\n${label}`, 0x57f287), true));
  } catch (error) {
    client.logger.error('Team modal update failed:', error);
    return interaction.editReply(v2Reply(errorView(translateTeamError(error)), true));
  }
}

async function updateErrorView(client, interaction, error, teamNumber) {
  const current = await getTeam(client, teamNumber).catch(() => null);
  const view = current
    ? container(`Team #${current.number} — ${current.name}`, `⚠️ ${translateTeamError(error)}\n\nNo changes were saved.`, 0xed4245, [
      new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`team:back:${current.number}`).setLabel('Back to Team').setStyle(ButtonStyle.Secondary)),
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
      .setPlaceholder('Select the team leader').setMinValues(1).setMaxValues(1);
    const response = await sendPanelFollowUp(interaction, v2Reply(container(
      `Create Team: ${name}`,
      'Choose a server member to lead this team. You will be recorded as its creator only.',
      0x5865f2,
      [new ActionRowBuilder().addComponents(select)]
    ), true), 'Preparing the leader selector.');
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
    return interaction.editReply(v2Reply(errorView('Team creation expired. Start again from the management panel.'), true));
  }
  try {
    const infoChannelId = String(client.config?.TEAM_INFO_CHANNEL_ID || '').trim();
    if (!/^\d{15,25}$/.test(infoChannelId)) throw new Error('Set TEAM_INFO_CHANNEL_ID before creating teams.');
    const infoChannel = await client.channels.fetch(infoChannelId);
    if (!infoChannel?.isTextBased?.() || infoChannel.guildId !== interaction.guildId || typeof infoChannel.send !== 'function') {
      throw new Error('The configured team information channel is unavailable in this server.');
    }
    const team = await createTeam(client, { name: pending.name, leaderId: interaction.values?.[0], createdBy: interaction.user.id, guildId: interaction.guildId });
    const fresh = await getTeam(client, team.number);
    return interaction.editReply(v2Reply(container(
      'Team Created',
      `**Team:** #${team.number} — ${team.name}\n**Leader:** <@${team.leaderId}>\n**Created by:** <@${team.createdBy}>\n${fresh?.messageRef ? 'The team information message was posted.' : 'The team was saved, but its information message could not be posted. Check channel permissions and configuration.'}`,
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
    const panel = teams.length ? teamPicker(teams) : container('No Teams', 'Create a team before opening the management interface.', 0x95a5a6);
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
    await interaction.followUp(v2Reply(errorView('Could not load teams. Please try again.'), true));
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

    if (action === 'create' && interaction.isButton()) return interaction.showModal(nameModal('team:create-name', 'Create a Team'));
    if (action === 'create-name' && interaction.isModalSubmit()) return handleCreateName(client, interaction);
    if (action === 'create' && parts[2] === 'leader' && interaction.isUserSelectMenu()) return handleCreateLeader(client, interaction, parts[3]);
    if (action === 'edit' && interaction.isButton()) return openEditPicker(client, interaction);

    if (action === 'teams-page' && interaction.isButton()) {
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('This list expired. Reopen team management.'), true));
      const teams = await listTeams(client).catch(() => []);
      const view = teams.length ? teamPicker(teams, Number(parts[2]) || 0) : container('No Teams', 'Create a team first.', 0x95a5a6);
      return interaction.update(v2Edit(view));
    }
    if (action === 'select' && interaction.isStringSelectMenu()) {
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('This list expired. Reopen team management.'), true));
      const team = await getTeam(client, Number(interaction.values[0])).catch(() => null);
      return interaction.update(v2Edit(team ? teamManagementView(team) : errorView('This team no longer exists. Select another team.')));
    }

    if (action === 'action' && interaction.isStringSelectMenu()) {
      const teamNumber = Number(parts[2]);
      const selectedAction = interaction.values[0];
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('This management panel expired or does not belong to you.'), true));
      if (selectedAction === 'rename' || selectedAction === 'penalty' || ['money', 'laundering'].includes(selectedAction)) {
        try {
          const token = saveTeamModalContext(client, interaction, teamNumber, selectedAction);
          return interaction.showModal(selectedAction === 'rename'
            ? nameModal(`team:rename-submit:${token}`, 'Rename Team')
            : selectedAction === 'penalty'
              ? financialModal(`team:penalty-submit:${token}`, selectedAction)
              : financialModal(`team:finance-submit:${selectedAction}:${token}`, selectedAction));
        } catch (error) {
          return interaction.reply(v2Reply(errorView(translateTeamError(error)), true));
        }
      }
      if (selectedAction === 'xp') {
        const team = await getTeam(client, teamNumber).catch(() => null);
        if (!team) return interaction.update(v2Edit(errorView('This team no longer exists.')));
        return interaction.update(v2Edit(xpModeView(team)));
      }
      if (selectedAction === 'penalties') {
        const team = await getTeam(client, teamNumber).catch(() => null);
        return interaction.update(v2Edit(team ? penaltyManagementView(team) : errorView('This team no longer exists.')));
      }
      if (['add', 'remove', 'leader'].includes(selectedAction)) {
        const team = await getTeam(client, teamNumber).catch(() => null);
        if (!team) return interaction.update(v2Edit(errorView('This team no longer exists.')));
        const names = await resolveNames(interaction.guild, team.members);
        return interaction.update(v2Edit(memberPicker(team, selectedAction, names)));
      }
    }

    if (action === 'penalties' && interaction.isButton()) {
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('This management panel expired or does not belong to you.'), true));
      const team = await getTeam(client, Number(parts[2])).catch(() => null);
      return interaction.update(v2Edit(team ? penaltyManagementView(team) : errorView('This team no longer exists.')));
    }
    if (action === 'penalty-history' && interaction.isButton()) {
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('This management panel expired or does not belong to you.'), true));
      const team = await getTeam(client, Number(parts[2])).catch(() => null);
      return interaction.update(v2Edit(team ? penaltyHistoryView(team) : errorView('This team no longer exists.')));
    }
    if (action === 'penalty-select' && interaction.isStringSelectMenu()) {
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('This management panel expired or does not belong to you.'), true));
      const team = await getTeam(client, Number(parts[2])).catch(() => null);
      const penalty = team?.penaltyHistory?.find(item => item.id === interaction.values[0] && item.status === 'UNPAID');
      return interaction.update(v2Edit(team && penalty ? penaltyConfirmView(team, penalty) : errorView('This unpaid penalty is no longer available. Refresh the penalty list.')));
    }
    if (action === 'penalty-pay' && interaction.isButton()) {
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('This management panel expired or does not belong to you.'), true));
      const teamNumber = Number(parts[2]);
      await interaction.deferUpdate();
      try {
        const result = await markPenaltyPaid(client, teamNumber, parts[3], interaction.user.id);
        return interaction.editReply(v2Edit(penaltyManagementView(result.team, `Payment recorded for **${result.penalty.description}** (${formatAmount(result.penalty.fineAmount)}).`)));
      } catch (error) {
        client.logger.error('Penalty payment update failed:', error);
        const current = await getTeam(client, teamNumber).catch(() => null);
        return interaction.editReply(v2Edit(current ? penaltyManagementView(current, translateTeamError(error)) : errorView(translateTeamError(error))));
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
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('This panel expired or does not belong to you.'), true));
      const team = await getTeam(client, Number(parts[2])).catch(() => null);
      return interaction.update(v2Edit(team ? teamManagementView(team) : errorView('This team no longer exists.')));
    }

    if (action === 'add' && interaction.isUserSelectMenu()) {
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('This panel expired or does not belong to you.'), true));
      const teamNumber = Number(parts[2]);
      await interaction.deferUpdate();
      try {
        await addMembers(client, teamNumber, interaction.values || []);
        const fresh = await getTeam(client, teamNumber);
        return interaction.editReply(v2Edit(fresh ? teamManagementView(fresh) : errorView('This team no longer exists.')));
      } catch (error) {
        client.logger.warn('Team member addition failed:', error.message);
        return updateErrorView(client, interaction, error, teamNumber);
      }
    }

    if (['remove', 'leader'].includes(action) && interaction.isStringSelectMenu()) {
      if (!teamSessionFor(client, interaction)) return interaction.reply(v2Reply(errorView('This panel expired or does not belong to you.'), true));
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
      return interaction.reply(v2Reply(errorView('This option is invalid or expired. Reopen team management and try again.'), true));
    }
  },
};

