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
    new ButtonBuilder().setCustomId('member:sell').setLabel('Sell Request').setEmoji('💰').setStyle(ButtonStyle.Success)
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

function sellReviewPanel(requests, page, total, selectedIds, ranks) {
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
  if (pieces.length) builder.addSectionComponents(...pieces);
  builder.addTextDisplayComponents(new TextDisplayBuilder().setContent(body));
  builder.addActionRowComponents(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`sell:page:previous:${Math.max(0, safePage - 1)}`).setLabel('Previous').setStyle(ButtonStyle.Secondary).setDisabled(safePage === 0),
    new ButtonBuilder().setCustomId(`sell:page:next:${Math.min(pageCount - 1, safePage + 1)}`).setLabel('Next').setStyle(ButtonStyle.Secondary).setDisabled(safePage >= pageCount - 1),
    new ButtonBuilder().setCustomId('sell:send').setLabel('Send').setStyle(ButtonStyle.Primary).setDisabled(selectedIds.size === 0)
  ));
  return builder;
}

module.exports = { container, memberServicesPanel, requestCard, sellReviewPanel, v2Edit, v2Reply };
