'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
} = require('discord.js');
const { formatAmount } = require('./formatters');

function container(title, body, color = 0x5865f2, rows = [], imageName = null) {
  const builder = new ContainerBuilder()
    .setAccentColor(color)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`# ${title}\n\n${body}`));
  if (imageName) {
    builder.addSeparatorComponents(new SeparatorBuilder());
    builder.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(`attachment://${imageName}`).setDescription('House screenshot')
    ));
  }
  if (rows.length) {
    builder.addSeparatorComponents(new SeparatorBuilder());
    builder.addActionRowComponents(...rows);
  }
  return builder;
}

function v2Reply(builder, ephemeral = false, options = {}) {
  return {
    ...options,
    components: [builder],
    flags: MessageFlags.IsComponentsV2 | (ephemeral ? MessageFlags.Ephemeral : 0),
    allowedMentions: options.allowedMentions || { parse: [] },
  };
}

function v2Edit(builder, options = {}) {
  return {
    ...options,
    components: [builder],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: options.allowedMentions || { parse: [] },
  };
}

function memberServicesPanel() {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('member:raid').setLabel('Raid').setEmoji('⚔️').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('member:sell').setLabel('Sell Request').setEmoji('💰').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('member:manage-requests').setLabel('Manage My Request').setEmoji('🛠️').setStyle(ButtonStyle.Secondary)
  );
  return container(
    'Member Services',
    'Use **Raid** to alert your team that your house is being raided. Use **Sell** to submit a request for administrator review.',
    0x5865f2,
    [row]
  );
}

function requestCard(request, rankInfo, selected = false) {
  const userLabel = request.displayName || request.username || `User ${request.userId}`;
  const teamLabel = rankInfo ? `Team #${rankInfo.number} ${rankInfo.name} · Rank ${rankInfo.rank}` : 'Unassigned';
  const button = new ButtonBuilder()
    .setCustomId(`sell:toggle:${request.id}`)
    .setLabel(selected ? 'Selected' : 'Select')
    .setStyle(selected ? ButtonStyle.Success : ButtonStyle.Secondary);
  return new SectionBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `**${userLabel}**\n${teamLabel}\nRequested amount: **${formatAmount(request.amount)}**`
    ))
    .setButtonAccessory(button);
}

function sellReviewPanel(requests, page, total, selectedIds, ranks, notice = '') {
  const pageCount = Math.max(1, Math.ceil(total / 5));
  const safePage = Math.max(0, Math.min(page, pageCount - 1));
  const pieces = requests.map(request => requestCard(request, ranks.get(request.userId), selectedIds.has(request.id)));
  const body = pieces.length
    ? `Page **${safePage + 1}/${pageCount}** · **${total}** pending requests · **${selectedIds.size}** selected`
    : 'There are no pending selling requests.\n\nPage **1/1** · **0** requests';
  const builder = new ContainerBuilder()
    .setAccentColor(0x2ecc71)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('# Selling Request Review'))
    .addSeparatorComponents(new SeparatorBuilder());
  if (notice) builder.addTextDisplayComponents(new TextDisplayBuilder().setContent(`**${notice}**`));
  if (pieces.length) builder.addSectionComponents(...pieces);
  builder.addTextDisplayComponents(new TextDisplayBuilder().setContent(body));
  builder.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`sell:page:previous:${Math.max(0, safePage - 1)}`).setLabel('Previous').setStyle(ButtonStyle.Secondary).setDisabled(safePage === 0),
    new ButtonBuilder().setCustomId(`sell:page:next:${Math.min(pageCount - 1, safePage + 1)}`).setLabel('Next').setStyle(ButtonStyle.Secondary).setDisabled(safePage >= pageCount - 1),
    new ButtonBuilder().setCustomId('sell:send').setLabel('Send').setStyle(ButtonStyle.Primary).setDisabled(selectedIds.size === 0),
    new ButtonBuilder().setCustomId('sell:reject-selected').setLabel('Reject Selected').setStyle(ButtonStyle.Danger).setDisabled(selectedIds.size === 0)
  ));
  return builder;
}

const MEMBER_REQUESTS_PAGE_SIZE = 25;

function memberRequestManagementPanel(requests, page, total, ranks, sessionToken, selectedRequestId = null, notice = '') {
  const pageCount = Math.max(1, Math.ceil(total / MEMBER_REQUESTS_PAGE_SIZE));
  const safePage = Math.max(0, Math.min(page, pageCount - 1));
  const options = requests.slice(safePage * MEMBER_REQUESTS_PAGE_SIZE, (safePage + 1) * MEMBER_REQUESTS_PAGE_SIZE).map(request => {
    const rank = ranks.get(request.userId);
    const team = rank ? `Team #${rank.number} ${rank.name}` : 'Unassigned';
    const name = String(request.displayName || request.username || `User ${request.userId}`);
    return {
      label: `${name} · ${formatAmount(request.amount)}`.slice(0, 100),
      value: String(request.id),
      description: `${team} · ${new Date(request.requestedAt).toLocaleDateString('en-US')}`.slice(0, 100),
      default: String(request.id) === selectedRequestId,
    };
  });
  const builder = new ContainerBuilder().setAccentColor(0x5865f2)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('# Manage My Sell Request'))
    .addSeparatorComponents(new SeparatorBuilder());
  if (notice) builder.addTextDisplayComponents(new TextDisplayBuilder().setContent(`**${notice}**`));
  builder.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `Page **${safePage + 1}/${pageCount}** · **${total}** pending request${total === 1 ? '' : 's'}\nSelect your request to edit or delete it.`
  ));
  if (options.length) {
    builder.addActionRowComponents(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`member:manage-select:${sessionToken}`)
        .setPlaceholder('Select a request')
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(options)
    ));
  }
  if (selectedRequestId) {
    const selected = requests.find(request => String(request.id) === selectedRequestId);
    if (selected) {
      const rank = ranks.get(selected.userId);
      const team = rank ? `Team #${rank.number} ${rank.name} · Rank ${rank.rank}` : 'Unassigned';
      builder.addTextDisplayComponents(new TextDisplayBuilder().setContent(
        `**Selected request**\n${selected.displayName || selected.username || `User ${selected.userId}`} · ${team}\nRequested amount: **${formatAmount(selected.amount)}**`
      ));
      builder.addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`member:manage-edit:${sessionToken}`).setLabel('Edit Request').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`member:manage-delete:${sessionToken}`).setLabel('Delete Request').setStyle(ButtonStyle.Danger)
      ));
    }
  }
  if (pageCount > 1) {
    builder.addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`member:manage-page:${sessionToken}:${Math.max(0, safePage - 1)}`).setLabel('Previous').setStyle(ButtonStyle.Secondary).setDisabled(safePage === 0),
      new ButtonBuilder().setCustomId(`member:manage-page-label:${sessionToken}:${safePage}`).setLabel(`Page ${safePage + 1}/${pageCount}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
      new ButtonBuilder().setCustomId(`member:manage-page:${sessionToken}:${Math.min(pageCount - 1, safePage + 1)}`).setLabel('Next').setStyle(ButtonStyle.Secondary).setDisabled(safePage === pageCount - 1)
    ));
  }
  builder.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`member:manage-refresh:${sessionToken}`).setLabel('Refresh Requests').setStyle(ButtonStyle.Secondary)
  ));
  return builder;
}

function memberRequestDeleteConfirmation(request, sessionToken) {
  const requester = request.displayName || request.username || `User ${request.userId}`;
  const builder = new ContainerBuilder().setAccentColor(0xed4245)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `# Confirm Request Deletion\n\nPermanently delete **${requester}**'s request for **${formatAmount(request.amount)}**? This cannot be undone.`
    ))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`member:manage-delete-confirm:${sessionToken}`).setLabel('Confirm Delete').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`member:manage-delete-cancel:${sessionToken}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary)
    ));
  return builder;
}

function sellRejectConfirmationPanel(count) {
  return new ContainerBuilder().setAccentColor(0xed4245)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `# Confirm Rejection\n\nReject **${count}** selected selling request${count === 1 ? '' : 's'}? Requesters will receive a notification. This cannot be undone.`
    ))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('sell:reject-confirm').setLabel('Confirm Rejection').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('sell:reject-cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary)
    ));
}

module.exports = {
  container,
  memberRequestDeleteConfirmation,
  memberRequestManagementPanel,
  memberServicesPanel,
  requestCard,
  sellRejectConfirmationPanel,
  sellReviewPanel,
  v2Edit,
  v2Reply,
};
