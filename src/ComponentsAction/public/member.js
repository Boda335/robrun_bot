'use strict';

const {
  ActionRowBuilder,
  ContainerBuilder,
  LabelBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  ModalBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
  WebhookClient,
} = require('discord.js');
const { randomUUID } = require('node:crypto');
const {
  container,
  memberRequestDeleteConfirmation,
  memberRequestManagementPanel,
  v2Reply,
} = require('../../core/memberServicesViews');
const {
  createSellRequest,
  deleteSellRequest,
  deliverDmQueue,
  getMemberPanel,
  getMemberRequestManagementSessions,
  getPendingRequestEditContexts,
  getSellModalContexts,
  getTable,
  isMemberPanelMessage,
  prioritizedPendingRequests,
  readHouseScreenshot,
  reserveRaidCooldown,
  sellRequestSnapshot,
  updateSellRequest,
} = require('../../core/memberServices');
const { listTeams } = require('../../core/teamManagement');
const { formatAmount, parseAmount } = require('../../core/formatters');
const { sendPanelFollowUp } = require('../../core/interactionResponses');

const activeSellForms = getSellModalContexts();
const FORM_TTL = 10 * 60_000;
const REQUEST_MANAGEMENT_TTL = 10 * 60_000;

function requiredModal(customId, title, fieldId, label, placeholder, maxLength = 16) {
  const input = new TextInputBuilder()
    .setCustomId(fieldId)
    .setLabel(label)
    .setPlaceholder(placeholder)
    .setStyle(TextInputStyle.Short)
    .setMinLength(1)
    .setMaxLength(maxLength)
    .setRequired(true);
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title)
    .addComponents(new ActionRowBuilder().addComponents(input));
}

function sellRequestMessage(request, team) {
  const details = [
    `**Requester:** <@${request.userId}>`,
    `**Team:** ${team ? `#${team.number} ${team.name}` : 'Unassigned'}`,
    `**Requested amount:** ${formatAmount(request.amount)}`,
    '**Status:** Pending',
  ].join('\n');
  return container('New Selling Request', details, 0x2ecc71);
}

function managementSessionError(client, interaction) {
  const configuredGuild = String(client.config?.MEMBER_SERVICES_GUILD_ID || '').trim();
  if (!/^\d{15,25}$/.test(configuredGuild)) return 'Member Services is not configured. Set MEMBER_SERVICES_GUILD_ID.';
  if (!interaction.inGuild?.() || interaction.guildId !== configuredGuild) return 'Manage your request in the configured Member Services server.';
  return null;
}

function liveRequestSession(client, interaction, token) {
  const error = managementSessionError(client, interaction);
  if (error) return { error };
  const sessions = getMemberRequestManagementSessions();
  const session = sessions.get(token);
  if (!session || session.expiresAt <= Date.now()) {
    if (session) sessions.delete(token);
    return { error: 'This request management session expired. Open Manage My Request again.' };
  }
  if (
    session.ownerId !== interaction.user.id ||
    session.guildId !== interaction.guildId ||
    session.channelId !== interaction.channelId ||
    session.messageId !== interaction.message?.id ||
    interaction.message?.author?.id !== client.user?.id
  ) return { error: 'This request management panel does not belong to you or is no longer available.' };
  return { session };
}

async function buildRequestManagementView(client, session, notice = '') {
  const snapshot = await prioritizedPendingRequests(client);
  const requests = snapshot.requests.filter(request => String(request.userId) === session.ownerId);
  const ranks = snapshot.ranks;
  const pageCount = Math.max(1, Math.ceil(requests.length / 25));
  session.page = Math.max(0, Math.min(session.page, pageCount - 1));
  if (session.selectedRequestId && !requests.some(request => request.id === session.selectedRequestId)) {
    session.selectedRequestId = null;
    session.deleteExpected = null;
    notice ||= 'The selected request is no longer pending. The list has been refreshed.';
  }
  return memberRequestManagementPanel(requests, session.page, requests.length, ranks, session.token, session.selectedRequestId, notice);
}

async function editOriginalManagePanel(client, session, notice = '') {
  const panel = await buildRequestManagementView(client, session, notice);
  const webhook = new WebhookClient({ id: session.applicationId, token: session.webhookToken });
  const updated = await webhook.editMessage(session.messageId, {
    components: [panel],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  });
  if (
    updated?.id !== session.messageId ||
    updated?.channelId !== session.channelId ||
    updated?.author?.id !== client.user.id ||
    (updated?.guildId && updated.guildId !== session.guildId)
  ) throw new Error('Could not verify the original request management panel.');
}

function requestEditModal(customId, request) {
  const input = new TextInputBuilder()
    .setCustomId('request_amount')
    .setStyle(TextInputStyle.Short)
    .setMinLength(1)
    .setMaxLength(32)
    .setRequired(true)
    .setValue(String(request.amount));
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle('Edit Sell Request')
    .addLabelComponents(new LabelBuilder()
      .setLabel('Requested amount')
      .setDescription('Enter a positive amount, such as 500 or 1.5k.')
      .setTextInputComponent(input));
}

async function openMemberRequestManager(client, interaction) {
  const error = managementSessionError(client, interaction);
  if (error) return interaction.reply(v2Reply(container('Manage My Request', error, 0xed4245), true));
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const snapshot = await prioritizedPendingRequests(client);
    const requests = snapshot.requests.filter(request => String(request.userId) === interaction.user.id);
    const { ranks } = snapshot;
    if (!requests.length) {
      return interaction.editReply(v2Reply(container('Manage My Request', 'You do not have a pending sell request to manage.', 0x95a5a6), true));
    }
    const sessions = getMemberRequestManagementSessions();
    const editContexts = getPendingRequestEditContexts();
    const now = Date.now();
    for (const [sessionToken, session] of sessions) if (session.expiresAt <= now) sessions.delete(sessionToken);
    for (const [editToken, context] of editContexts) if (context.expiresAt <= now) editContexts.delete(editToken);
    while (sessions.size >= 300) sessions.delete(sessions.keys().next().value);

    const token = randomUUID().replace(/-/g, '');
    const session = {
      token,
      ownerId: interaction.user.id,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      applicationId: client.application.id,
      webhookToken: interaction.token,
      page: 0,
      selectedRequestId: null,
      deleteExpected: null,
      confirmingDelete: false,
      messageId: null,
      expiresAt: now + REQUEST_MANAGEMENT_TTL,
    };
    const message = await sendPanelFollowUp(interaction, {
      components: [memberRequestManagementPanel(requests, 0, requests.length, ranks, token)],
      flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    }, 'Preparing the request management panel.');
    if (!message?.id || message.author?.id !== client.user.id || message.channelId !== interaction.channelId) {
      throw new Error('The request management panel could not be verified.');
    }
    session.messageId = message.id;
    sessions.set(token, session);
    const timer = setTimeout(() => {
      sessions.delete(token);
      for (const [editToken, context] of editContexts) if (context.sessionToken === token) editContexts.delete(editToken);
    }, REQUEST_MANAGEMENT_TTL);
    timer.unref?.();
  } catch (caught) {
    client.logger.error('Could not open Member Services request management:', caught);
    return interaction.editReply(v2Reply(container('Manage My Request', 'Could not load your request. Please try again.', 0xed4245), true));
  }
}

async function submitManagedRequestEdit(client, interaction, sessionToken, editToken) {
  const error = managementSessionError(client, interaction);
  if (error) return interaction.reply(v2Reply(container('Edit Request', error, 0xed4245), true));
  const contexts = getPendingRequestEditContexts();
  const context = contexts.get(editToken);
  const session = getMemberRequestManagementSessions().get(sessionToken);
  if (
    !context || context.expiresAt <= Date.now() || context.sessionToken !== sessionToken ||
    context.ownerId !== interaction.user.id || context.guildId !== interaction.guildId ||
    context.channelId !== interaction.channelId || !session || session.ownerId !== interaction.user.id ||
    session.guildId !== interaction.guildId || session.channelId !== interaction.channelId ||
    session.expiresAt <= Date.now()
  ) return interaction.reply(v2Reply(container('Edit Request', 'This edit form expired or does not belong to you. Reopen Manage My Request.', 0xed4245), true));
  if (context.processing) return interaction.reply(v2Reply(container('Edit Request', 'This request is already being updated.', 0xf1c40f), true));

  let amount;
  try {
    amount = parseAmount(interaction.fields.getTextInputValue('request_amount'));
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter a positive amount.');
  } catch (caught) {
    return interaction.reply(v2Reply(container('Invalid Amount', caught.message, 0xed4245), true));
  }

  context.processing = true;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const updated = await updateSellRequest(client, context.requestId, amount, interaction.user.id, context.expected, interaction.user.id);
    contexts.delete(editToken);
    session.selectedRequestId = updated.id;
    try {
      await editOriginalManagePanel(client, session, 'Request updated. The list now shows the saved amount.');
    } catch (panelError) {
      client.logger.warn('Updated request, but could not refresh its management panel:', panelError);
    }
    return interaction.editReply(v2Reply(container('Request Updated', `The request amount was updated to **${formatAmount(updated.amount)}**.`, 0x57f287), true));
  } catch (caught) {
    context.processing = false;
    client.logger.warn('Could not update a Member Services request:', caught);
    try { await editOriginalManagePanel(client, session, caught.message); }
    catch (panelError) { client.logger.warn('Could not refresh the request management panel after an edit conflict:', panelError); }
    return interaction.editReply(v2Reply(container('Request Not Updated', caught.message || 'Could not update this request. Refresh the list and try again.', 0xed4245), true));
  }
}

async function manageMemberRequest(client, interaction, parts) {
  const token = parts[2];
  const { session, error } = liveRequestSession(client, interaction, token);
  if (error) return interaction.reply(v2Reply(container('Manage My Request', error, 0xed4245), true));
  const action = parts[1];

  if (action === 'manage-select' && interaction.isStringSelectMenu()) {
    const all = await prioritizedPendingRequests(client);
    const snapshot = { ...all, requests: all.requests.filter(request => String(request.userId) === session.ownerId) };
    const request = snapshot.requests.slice(session.page * 25, session.page * 25 + 25).find(item => item.id === interaction.values[0]);
    if (!request) {
      session.selectedRequestId = null;
      const view = memberRequestManagementPanel(snapshot.requests, session.page, snapshot.requests.length, snapshot.ranks, token, null, 'That request is no longer available. The list has been refreshed.');
      return interaction.update({ components: [view], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
    }
    session.selectedRequestId = request.id;
    session.deleteExpected = null;
    session.confirmingDelete = false;
    return interaction.update({ components: [memberRequestManagementPanel(snapshot.requests, session.page, snapshot.requests.length, snapshot.ranks, token, request.id)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  }

  if (action === 'manage-page' && interaction.isButton()) {
    const requestedPage = Number(parts[3]);
    if (!Number.isSafeInteger(requestedPage) || requestedPage < 0) return interaction.reply(v2Reply(container('Manage Requests', 'That page selection is invalid.', 0xed4245), true));
    session.page = requestedPage;
    session.selectedRequestId = null;
    session.confirmingDelete = false;
    return interaction.update({ components: [await buildRequestManagementView(client, session)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  }

  if (action === 'manage-refresh' && interaction.isButton()) {
    return interaction.update({ components: [await buildRequestManagementView(client, session)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  }

  if (action === 'manage-edit' && interaction.isButton()) {
    const { requests: allRequests } = await prioritizedPendingRequests(client);
    const requests = allRequests.filter(item => String(item.userId) === session.ownerId);
    const request = requests.find(item => item.id === session.selectedRequestId);
    if (!request) return interaction.update({ components: [await buildRequestManagementView(client, session, 'Select a pending request before editing.')], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
    const editToken = randomUUID().replace(/-/g, '');
    const contexts = getPendingRequestEditContexts();
    contexts.set(editToken, {
      sessionToken: token,
      requestId: request.id,
      ownerId: interaction.user.id,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      expected: sellRequestSnapshot(request),
      processing: false,
      expiresAt: Math.min(Date.now() + REQUEST_MANAGEMENT_TTL, session.expiresAt),
    });
    const timer = setTimeout(() => contexts.delete(editToken), Math.max(1, contexts.get(editToken).expiresAt - Date.now()));
    timer.unref?.();
    return interaction.showModal(requestEditModal(`member:manage-edit-submit:${token}:${editToken}`, request));
  }

  if (action === 'manage-delete' && interaction.isButton()) {
    const { requests: allRequests } = await prioritizedPendingRequests(client);
    const requests = allRequests.filter(item => String(item.userId) === session.ownerId);
    const request = requests.find(item => item.id === session.selectedRequestId);
    if (!request) return interaction.update({ components: [await buildRequestManagementView(client, session, 'Select a pending request before deleting.')], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
    session.deleteExpected = sellRequestSnapshot(request);
    session.confirmingDelete = true;
    return interaction.update({ components: [memberRequestDeleteConfirmation(request, token)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  }

  if (action === 'manage-delete-cancel' && interaction.isButton()) {
    if (!session.confirmingDelete) return interaction.reply(v2Reply(container('Manage Requests', 'This delete confirmation is no longer active.', 0xed4245), true));
    session.confirmingDelete = false;
    session.deleteExpected = null;
    return interaction.update({ components: [await buildRequestManagementView(client, session)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  }

  if (action === 'manage-delete-confirm' && interaction.isButton()) {
    if (!session.confirmingDelete || !session.selectedRequestId || !session.deleteExpected) return interaction.reply(v2Reply(container('Manage Requests', 'This delete confirmation is no longer active.', 0xed4245), true));
    await interaction.deferUpdate();
    try {
      const deleted = await deleteSellRequest(client, session.selectedRequestId, session.deleteExpected, interaction.user.id);
      session.selectedRequestId = null;
      session.deleteExpected = null;
      session.confirmingDelete = false;
      return interaction.editReply({ components: [await buildRequestManagementView(client, session, `Deleted the request from ${deleted.displayName || deleted.username || 'the selected user'}.`)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
    } catch (caught) {
      session.confirmingDelete = false;
      session.deleteExpected = null;
      client.logger.warn('Could not delete a Member Services request:', caught);
      return interaction.editReply({ components: [await buildRequestManagementView(client, session, caught.message)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
    }
  }

  return interaction.reply(v2Reply(container('Manage Requests', 'This request management action is no longer valid.', 0xed4245), true));
}

async function postSellRequest(client, interaction, request, team) {
  const channelId = String(client.config.SELL_REQUESTS_CHANNEL_ID || '').trim();
  if (!/^\d{15,25}$/.test(channelId)) throw new Error('SELL_REQUESTS_CHANNEL_ID is not configured.');
  const channel = await client.channels.fetch(channelId);
  const expectedGuild = String(client.config.MEMBER_SERVICES_GUILD_ID || interaction.guildId);
  if (!channel?.isTextBased?.() || channel.guildId !== expectedGuild || typeof channel.send !== 'function') {
    throw new Error('The configured selling requests channel is unavailable.');
  }
  await channel.send({
    components: [sellRequestMessage(request, team)],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [], users: [request.userId], repliedUser: false },
  });
}

async function beginRaid(client, interaction) {
  const houses = await getTable(client, 'houses');
  houses.cacheService?.delete(interaction.user.id);
  const current = await houses.get(interaction.user.id);
  if (!current) {
    return interaction.reply(v2Reply(container('Raid Service', 'Register your house before requesting a raid.', 0xed4245), true));
  }

  let cooldown;
  try {
    cooldown = await reserveRaidCooldown(client, interaction.guildId, interaction.user.id);
  } catch (error) {
    client.logger.error('Could not reserve a raid cooldown:', error);
    return interaction.reply(v2Reply(container('Raid Service Unavailable', 'The raid service is temporarily unavailable. Please try again later.', 0xed4245), true));
  }
  if (!cooldown.allowed) {
    return interaction.reply(v2Reply(container('Raid Cooldown', `You can request another raid <t:${Math.ceil(cooldown.expiresAt / 1000)}:R>.`, 0xed4245), true));
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    houses.cacheService?.delete(interaction.user.id);
    const house = await houses.get(interaction.user.id);
    if (!house) return interaction.editReply(v2Reply(container('Raid Service Unavailable', 'Your house record is no longer available. Register your house before requesting a raid.', 0xed4245), true));
    const channelId = String(client.config.RAID_ANNOUNCEMENTS_CHANNEL_ID || '').trim();
    const roleId = String(client.config.RAID_NOTIFICATION_ROLE_ID || '').trim();
    if (!/^\d{15,25}$/.test(channelId) || !/^\d{15,25}$/.test(roleId)) {
      return interaction.editReply(v2Reply(container('Raid Service Unavailable', 'The raid announcement channel or notification role is not configured.', 0xed4245), true));
    }
    const channel = await client.channels.fetch(channelId);
    const expectedGuild = String(client.config.MEMBER_SERVICES_GUILD_ID || interaction.guildId);
    if (!channel?.isTextBased?.() || channel.guildId !== expectedGuild || typeof channel.send !== 'function') {
      return interaction.editReply(v2Reply(container('Raid Service Unavailable', 'The configured raid announcement channel is unavailable.', 0xed4245), true));
    }

    const image = await readHouseScreenshot(house);
    const content = [
      `## <@&${roleId}> — House Raid`,
      `**${interaction.user} is being raided.**`,
      `**District:** ${house.district}`,
      `**Settlement:** ${house.settlementName}`,
      `**Settlement number:** ${house.settlementNumber}`,
      `**Location:** ${house.location}`,
      ...(image ? ['**House screenshot:**'] : []),
    ].join('\n');
    const announcement = new ContainerBuilder()
      .setAccentColor(0xe74c3c)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(content));
    if (image) {
      announcement.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(`attachment://${image.name}`).setDescription('Registered house screenshot')
      ));
    }
    await channel.send({
      components: [announcement],
      flags: MessageFlags.IsComponentsV2,
      ...(image ? { files: [{ attachment: image.absolute, name: image.name }] } : {}),
      allowedMentions: { parse: [], roles: [roleId], users: [interaction.user.id], repliedUser: false },
    });

    // Team lookup and DM delivery are deliberately isolated from the public
    // announcement. A storage or DM failure must never undo that announcement.
    void (async () => {
      try {
        const teams = await listTeams(client);
        const recipients = [...new Set(teams.flatMap(team => [team.leaderId, ...team.members]).filter(Boolean))];
        await deliverDmQueue(client, recipients, () => image ? ({
        components: [new ContainerBuilder()
          .setAccentColor(0xe74c3c)
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(
            `# Raid Alert\n\n<@${interaction.user.id}> is being raided.\n\n**House Details**\n**District:** ${house.district}\n**Settlement:** ${house.settlementName}\n**Settlement number:** ${house.settlementNumber}\n**Location:** ${house.location}`
          ))
          .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
          new MediaGalleryItemBuilder().setURL(`attachment://${image.name}`).setDescription('Registered house screenshot')
          ))],
        flags: MessageFlags.IsComponentsV2,
        files: [{ attachment: image.absolute, name: image.name }],
        allowedMentions: { parse: [], users: [interaction.user.id], repliedUser: false },
        }) : ({
        components: [container(
          'Raid Alert',
          `<@${interaction.user.id}> is being raided.\n\n**House Details**\n**District:** ${house.district}\n**Settlement:** ${house.settlementName}\n**Settlement number:** ${house.settlementNumber}\n**Location:** ${house.location}`,
          0xe74c3c
        )],
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [], users: [interaction.user.id], repliedUser: false },
        }), 'Raid alert');
      } catch (error) {
        client.logger.error('Raid recipient notification failed:', error.message);
      }
    })();
    return interaction.editReply(v2Reply(container('Raid Announced', 'The alert was posted. Direct messages are being sent to team members.', 0x57f287), true));
  } catch (error) {
    client.logger.error('Raid request failed:', error);
    return interaction.editReply(v2Reply(container('Could Not Announce Raid', 'Could not post the raid alert. Contact an administrator.', 0xed4245), true));
  }
}

async function submitSellRequest(client, interaction, token) {
  const context = activeSellForms.get(token);
  activeSellForms.delete(token);
  if (!context || context.expiresAt < Date.now() || context.ownerId !== interaction.user.id || context.guildId !== interaction.guildId || context.channelId !== interaction.channelId) {
    return interaction.reply(v2Reply(container('Sell Request', 'This form expired or does not belong to you. Open a new form from the Member Services panel.', 0xed4245), true));
  }
  const text = interaction.fields.getTextInputValue('selling_amount').trim();
  let amount;
  try { amount = parseAmount(text); if (amount <= 0) throw new Error('The amount must be greater than zero.'); }
  catch (error) { return interaction.reply(v2Reply(container('Invalid Amount', error.message, 0xed4245), true)); }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const memberPanel = await getMemberPanel(client);
    if (!memberPanel || memberPanel.messageId !== context.panelMessageId || memberPanel.guildId !== context.guildId || memberPanel.channelId !== context.channelId) {
      return interaction.editReply(v2Reply(container('Sell Request', 'The Member Services panel was updated. Open a selling form from the current panel.', 0xed4245), true));
    }
    const sourceChannel = await client.channels.fetch(context.channelId);
    const sourceMessage = sourceChannel?.messages
      ? await sourceChannel.messages.fetch(context.panelMessageId).catch(() => null)
      : null;
    if (!sourceMessage || sourceMessage.author?.id !== client.user.id || sourceMessage.channelId !== context.channelId) {
      return interaction.editReply(v2Reply(container('Sell Request', 'The Member Services panel is no longer available. Contact an administrator.', 0xed4245), true));
    }
    const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
    if (!member) return interaction.editReply(v2Reply(container('Sell Request', 'You must be a member of this server to submit a request.', 0xed4245), true));
    const { request, team } = await createSellRequest(client, interaction, amount);
    let notice = 'Your selling request was saved and is awaiting administrator review.';
    try {
      await postSellRequest(client, interaction, request, team);
    } catch (error) {
      client.logger.error('Could not post a selling request notification:', error.message);
      notice += ' The request was saved, but the administrator notification could not be sent.';
    }
    return interaction.editReply(v2Reply(container('Selling Request Submitted', notice, 0x57f287), true));
  } catch (error) {
    if (/already have a pending|already have a pending selling request/i.test(error.message || '')) {
      return interaction.editReply(v2Reply(container('You Already Have a Pending Request', error.message, 0xf1c40f), true));
    }
    client.logger.error('Selling request submission failed:', error);
    return interaction.editReply(v2Reply(container('Sell Request', 'Could not save your request. Please try again later.', 0xed4245), true));
  }
}

async function finalizeManagedRequestEdit(client, interaction, parts) {
  if (!interaction.inGuild?.()) return interaction.reply(v2Reply(container('Edit Request', 'This service is only available in the configured server.', 0xed4245), true));
  return submitManagedRequestEdit(client, interaction, parts[2], parts[3]);
}

module.exports = {
  name: 'member',
  customId: 'member',
  enabled: true,
  botPermissions: [],
  userPermissions: [],

  async action(client, interaction) {
    const parts = String(interaction.customId || '').split(':');
    const action = parts[1];

    if (action === 'manage-edit-submit' && interaction.isModalSubmit()) {
      return finalizeManagedRequestEdit(client, interaction, parts);
    }
    if (action === 'sell-submit' && interaction.isModalSubmit()) {
      if (!interaction.inGuild?.()) return interaction.reply(v2Reply(container('Sell Request', 'This service is only available in the configured server.', 0xed4245), true));
      return submitSellRequest(client, interaction, parts[2]);
    }
    if (!interaction.inGuild?.()) {
      return interaction.reply(v2Reply(container('Member Services', 'This service is only available in the configured server.', 0xed4245), true));
    }
    if (action?.startsWith('manage-') && action !== 'manage-requests') {
      return manageMemberRequest(client, interaction, parts);
    }
    let validPanel = false;
    try { validPanel = await isMemberPanelMessage(interaction, client); } catch (error) {
      return interaction.reply(v2Reply(container('Member Services', error.message, 0xed4245), true));
    }
    if (!validPanel) {
      return interaction.reply(v2Reply(container('Member Services', 'This is not the current Member Services panel. Use the configured panel.', 0xed4245), true));
    }

    if (action === 'raid' && interaction.isButton()) return beginRaid(client, interaction);
    if (action === 'manage-requests' && interaction.isButton()) return openMemberRequestManager(client, interaction);
    if (action === 'sell' && interaction.isButton()) {
      const token = randomUUID().replace(/-/g, '');
      for (const [key, value] of activeSellForms) if (value.expiresAt <= Date.now()) activeSellForms.delete(key);
      activeSellForms.set(token, {
        ownerId: interaction.user.id,
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        panelMessageId: interaction.message.id,
        expiresAt: Date.now() + FORM_TTL,
      });
      const timer = setTimeout(() => activeSellForms.delete(token), FORM_TTL);
      timer.unref?.();
      return interaction.showModal(requiredModal(`member:sell-submit:${token}`, 'Send Sell Request', 'selling_amount', 'Requested amount', 'For example: 500k or 1.5m'));
    }
  },
};
