'use strict';

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, StringSelectMenuBuilder, TextDisplayBuilder, UserSelectMenuBuilder } = require('discord.js');
const { MAX_MEMBERS } = require('./teamManagement');
const { formatAmount } = require('./formatters');

const TEAM_PAGE_SIZE = 25;
const LEADERBOARD_PAGE_SIZE = 10;
const FINANCIAL_FIELDS = ['money', 'laundering'];

function container(title, description = '', accentColor = 0x5865f2, rows = []) {
  const builder = new ContainerBuilder().setAccentColor(accentColor).addTextDisplayComponents(new TextDisplayBuilder().setContent([`# ${title}`, description].filter(Boolean).join('\n\n')));
  if (rows.length) builder.addActionRowComponents(...rows);
  return builder;
}

function v2Reply(builder, ephemeral = false) {
  return { components: [builder], flags: MessageFlags.IsComponentsV2 | (ephemeral ? MessageFlags.Ephemeral : 0), allowedMentions: { parse: [] } };
}

function v2Edit(builder) {
  return { components: [builder], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

function errorView(message) {
  return container('Team Management', message, 0xed4245);
}

function hasAdminRole(interaction, client) {
  const roleId = String(client.config?.TEAM_ADMIN_ROLE_ID || '').trim();
  if (!/^\d{15,25}$/.test(roleId) || !interaction.inGuild?.()) return false;
  const roles = interaction.member?.roles;
  if (roles?.cache?.has) return roles.cache.has(roleId);
  if (Array.isArray(roles)) return roles.includes(roleId);
  return false;
}

function authorizationError(client) {
  if (!/^\d{15,25}$/.test(String(client.config?.TEAM_ADMIN_ROLE_ID || '').trim())) {
    return 'Team management is not configured. Set TEAM_ADMIN_ROLE_ID in the environment.';
  }
  return 'You need the configured team administrator role to use this action.';
}

function teamPanel() {
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('team:create').setLabel('Create Team').setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId('team:edit').setLabel('Manage Teams').setStyle(ButtonStyle.Primary));
  return container('Team Management', 'Create a team and choose its leader, or select a team to manage its members, finances, XP, and penalties.', 0x5865f2, [row]);
}

function teamPicker(teams, page = 0) {
  const pageCount = Math.max(1, Math.ceil(teams.length / TEAM_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), pageCount - 1);
  const visible = teams.slice(safePage * TEAM_PAGE_SIZE, (safePage + 1) * TEAM_PAGE_SIZE);
  const select = new StringSelectMenuBuilder()
    .setCustomId('team:select')
    .setPlaceholder('Select a team to manage')
    .addOptions(
      visible.map(team => ({
        label: `#${team.number} ${team.name}`.slice(0, 100),
        value: String(team.number),
        description: `Team number ${team.number}`,
      }))
    );
  const rows = [new ActionRowBuilder().addComponents(select)];
  if (pageCount > 1)
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`team:teams-page:${Math.max(0, safePage - 1)}`)
          .setLabel('Previous')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(safePage === 0),
        new ButtonBuilder()
          .setCustomId(`team:teams-page:${Math.min(pageCount - 1, safePage + 1)}`)
          .setLabel(`Page ${safePage + 1}/${pageCount}`)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true),
        new ButtonBuilder()
          .setCustomId(`team:teams-page:${Math.min(pageCount - 1, safePage + 1)}`)
          .setLabel('Next')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(safePage === pageCount - 1)
      )
    );
  return container('Select a Team', 'Choose the team you want to manage.', 0x5865f2, rows);
}

function formatNumber(value) {
  return formatAmount(value);
}

function teamManagementView(team) {
  const members = team.members.length ? team.members.map(id => `- <@${id}>`).join('\n') : 'No additional members';
  const activePenalties = (team.penaltyHistory || []).filter(item => item.status === 'UNPAID');
  const summary = [`**Leader:** <@${team.leaderId}>`, `**Members (${team.members.length + 1}/${MAX_MEMBERS + 1}):**\n${members}`, `**Money:** ${formatNumber(team.money)}`, `**Laundering:** ${formatNumber(team.laundering)}`, `**XP:** ${formatNumber(team.xp)}`, `**Unpaid penalties:** ${activePenalties.length} · ${formatNumber(team.penalties)}`].join('\n');
  const actions = new StringSelectMenuBuilder()
    .setCustomId(`team:action:${team.number}`)
    .setPlaceholder('Choose a team action')
    .addOptions([
      { label: 'Rename Team', value: 'rename', description: 'Change the team name' },
      { label: 'Add Members', value: 'add', description: 'Add one or two members' },
      { label: 'Remove Member', value: 'remove', description: 'Choose a current member to remove' },
      { label: 'Change Leader', value: 'leader', description: 'Choose a current member as leader' },
      { label: 'Manage XP', value: 'xp', description: 'Add or remove XP' },
      { label: 'Edit Money', value: 'money', description: 'Update team money' },
      { label: 'Edit Laundering', value: 'laundering', description: 'Update laundering value' },
      { label: 'Issue Penalty', value: 'penalty', description: 'Record a violation and fine' },
      { label: 'Manage Penalties', value: 'penalties', description: 'Review unpaid fines and payment history' },
    ]);
  return container(`Team #${team.number} — ${team.name}`, summary, 0x5865f2, [new ActionRowBuilder().addComponents(actions)]);
}
async function resolveNames(guild, ids) {
  const names = new Map();
  await Promise.all(
    ids.map(async id => {
      const member = guild.members.cache.get(id) ?? (await guild.members.fetch(id).catch(() => null));
      names.set(id, member?.displayName ?? member?.user?.username ?? `Unknown (${id})`);
    })
  );
  return names;
}
function memberPicker(team, action, names = new Map()) {
  const title = action === 'add' ? 'Add Team Members' : action === 'remove' ? 'Remove a Team Member' : 'Choose a New Leader';
  const rows = [];
  const canSelect = action === 'add' ? team.members.length < MAX_MEMBERS : team.members.length > 0;
  if (canSelect) {
    const menu =
      action === 'add'
        ? new UserSelectMenuBuilder()
            .setCustomId(`team:add:${team.number}`)
            .setPlaceholder('Select one or two members')
            .setMinValues(1)
            .setMaxValues(Math.min(2, MAX_MEMBERS - team.members.length))
        : new StringSelectMenuBuilder()
            .setCustomId(`team:${action}:${team.number}`)
            .setPlaceholder(action === 'remove' ? 'Select a member to remove' : 'Select the new leader')
            .addOptions(
              team.members.map((id, index) => ({
                label: (names.get(id) ?? `Member ${index + 1}`).slice(0, 100),
                value: id,
                description: `Member ${index + 1} in the list above`,
              }))
            );
    rows.push(new ActionRowBuilder().addComponents(menu));
  }
  rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`team:back:${team.number}`).setLabel('Back to Team').setStyle(ButtonStyle.Secondary)));
  const prompt = action === 'add' ? (team.members.length >= MAX_MEMBERS ? 'This team is full and cannot accept more members.' : 'Select one or two users. Existing members and users on another team cannot be added.') : team.members.length === 0 ? 'This team has no additional members.' : "Only this team's current members are listed. The current leader cannot be removed or selected again.";
  const visibleMembers = team.members.length ? `\n\n**Current Members:**\n${team.members.map((id, index) => `${index + 1}. <@${id}>`).join('\n')}` : '';
  return container(title, `${prompt}${visibleMembers}`, canSelect ? 0x5865f2 : 0xed4245, rows);
}

function xpModeView(team) {
  return container(`Team #${team.number} XP`, `**Team:** ${team.name}\n**Current XP:** ${formatNumber(team.xp)}`, 0x5865f2, [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`team:xp-add:${team.number}`).setLabel('Add XP').setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId(`team:xp-remove:${team.number}`).setLabel('Remove XP').setStyle(ButtonStyle.Danger), new ButtonBuilder().setCustomId(`team:back:${team.number}`).setLabel('Back to Team').setStyle(ButtonStyle.Secondary))]);
}

function leaderboardView(teams, page = 0) {
  const sorted = [...teams].sort((a, b) => b.xp - a.xp || a.number - b.number);
  const pageCount = Math.max(1, Math.ceil(sorted.length / LEADERBOARD_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), pageCount - 1);
  const lines = sorted.slice(safePage * LEADERBOARD_PAGE_SIZE, (safePage + 1) * LEADERBOARD_PAGE_SIZE).map((team, index) => `${safePage * LEADERBOARD_PAGE_SIZE + index + 1}. **#${team.number} ${team.name}** — Leader: <@${team.leaderId}> — **${formatNumber(team.xp)} XP**`);
  const rows = [];
  if (pageCount > 1)
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`team:leaderboard-page:${Math.max(0, safePage - 1)}`)
          .setLabel('Previous')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(safePage === 0),
        new ButtonBuilder()
          .setCustomId(`team:leaderboard-page:${safePage}`)
          .setLabel(`Page ${safePage + 1}/${pageCount}`)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true),
        new ButtonBuilder()
          .setCustomId(`team:leaderboard-page:${Math.min(pageCount - 1, safePage + 1)}`)
          .setLabel('Next')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(safePage === pageCount - 1)
      )
    );
  return container('Team XP Leaderboard', lines.length ? lines.join('\n') : 'No teams have been created yet.', 0xf1c40f, rows);
}

function penaltyManagementView(team, notice = '') {
  const active = (team.penaltyHistory || []).filter(item => item.status === 'UNPAID');
  const rows = [];
  if (active.length) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`team:penalty-select:${team.number}`)
      .setPlaceholder('Select an unpaid penalty')
      .addOptions(
        active.slice(0, 25).map(item => ({
          label: `${item.description} — ${formatNumber(item.fineAmount)}`.slice(0, 100),
          value: item.id,
          description: `Issued ${new Date(item.createdAt).toLocaleDateString('en-US')} · Unpaid`.slice(0, 100),
        }))
      );
    rows.push(new ActionRowBuilder().addComponents(menu));
  }
  rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`team:penalty-history:${team.number}`).setLabel('View Penalty History').setStyle(ButtonStyle.Secondary), new ButtonBuilder().setCustomId(`team:back:${team.number}`).setLabel('Back to Team').setStyle(ButtonStyle.Secondary)));
  const text = [
    notice,
    active.length
      ? `**Unpaid Penalties (${active.length}):**\n${active
          .slice(0, 10)
          .map(item => `• ${item.description} — ${formatNumber(item.fineAmount)}`)
          .join('\n')}`
      : 'This team has no unpaid penalties.',
  ]
    .filter(Boolean)
    .join('\n\n');
  return container(`Penalties — Team #${team.number}`, text, 0xf1c40f, rows);
}

function penaltyConfirmView(team, penalty) {
  return container(`Confirm Fine Payment — Team #${team.number}`, `**Violation:** ${penalty.description}\n**Fine:** ${formatNumber(penalty.fineAmount)}\n**Status:** Unpaid\n\nConfirm that this fine has been paid.`, 0xf1c40f, [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`team:penalty-pay:${team.number}:${penalty.id}`).setLabel('Confirm Payment').setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId(`team:penalties:${team.number}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary))]);
}

function penaltyHistoryView(team) {
  const records = [...(team.penaltyHistory || [])].reverse().slice(0, 20);
  const body = records.length
    ? records
        .map(item => {
          const issuedAt = Math.floor(new Date(item.createdAt).getTime() / 1000);
          const paidAt = item.paidAt ? Math.floor(new Date(item.paidAt).getTime() / 1000) : null;
          return `**${item.status === 'PAID' ? 'Paid' : item.status === 'UNPAID' ? 'Unpaid' : 'Legacy'}** — ${item.description} — ${formatNumber(item.fineAmount)}\nIssued by <@${item.issuedBy || item.addedBy || '0'}> · <t:${issuedAt}:F>${item.paidBy ? `\nPaid by <@${item.paidBy}> · <t:${paidAt}:F>` : ''}`;
        })
        .join('\n\n')
    : 'No penalty history has been recorded.';
  return container(`Penalty History — Team #${team.number}`, body.slice(0, 3900), 0x5865f2, [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`team:penalties:${team.number}`).setLabel('Back to Penalties').setStyle(ButtonStyle.Secondary))]);
}

module.exports = {
  LEADERBOARD_PAGE_SIZE,
  TEAM_PAGE_SIZE,
  authorizationError,
  container,
  errorView,
  hasAdminRole,
  memberPicker,
  penaltyConfirmView,
  penaltyHistoryView,
  penaltyManagementView,
  teamManagementView,
  teamPanel,
  teamPicker,
  v2Edit,
  v2Reply,
  leaderboardView,
  xpModeView,
  resolveNames
};
