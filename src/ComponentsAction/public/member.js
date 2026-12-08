'use strict';

const {
  ActionRowBuilder,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  ModalBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { randomUUID } = require('node:crypto');
const { container, v2Reply } = require('../../core/memberServicesViews');
const {
  createSellRequest,
  deliverDmQueue,
  getMemberPanel,
  getSellModalContexts,
  getTable,
  isMemberPanelMessage,
  readHouseScreenshot,
  reserveRaidCooldown,
} = require('../../core/memberServices');
const { listTeams } = require('../../core/teamManagement');
const { formatAmount, parseAmount } = require('../../core/formatters');

const activeSellForms = getSellModalContexts();
const FORM_TTL = 10 * 60_000;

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

module.exports = {
  name: 'member',
  customId: 'member',
  enabled: true,
  botPermissions: [],
  userPermissions: [],

  async action(client, interaction) {
    const parts = String(interaction.customId || '').split(':');
    const action = parts[1];

    if (action === 'sell-submit' && interaction.isModalSubmit()) {
      if (!interaction.inGuild?.()) return interaction.reply(v2Reply(container('Sell Request', 'This service is only available in the configured server.', 0xed4245), true));
      return submitSellRequest(client, interaction, parts[2]);
    }
    if (!interaction.inGuild?.()) {
      return interaction.reply(v2Reply(container('Member Services', 'This service is only available in the configured server.', 0xed4245), true));
    }
    let validPanel = false;
    try { validPanel = await isMemberPanelMessage(interaction, client); } catch (error) {
      return interaction.reply(v2Reply(container('Member Services', error.message, 0xed4245), true));
    }
    if (!validPanel) {
      return interaction.reply(v2Reply(container('Member Services', 'This is not the current Member Services panel. Use the configured panel.', 0xed4245), true));
    }

    if (action === 'raid' && interaction.isButton()) return beginRaid(client, interaction);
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
