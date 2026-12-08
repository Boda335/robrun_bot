'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  UserSelectMenuBuilder,
} = require('discord.js');
const { MAX_MEMBERS } = require('./teamManagement');
const { formatAmount } = require('./formatters');

const TEAM_PAGE_SIZE = 25;
const LEADERBOARD_PAGE_SIZE = 10;
const FINANCIAL_FIELDS = ['money', 'laundering'];

function container(title, description = '', accentColor = 0x5865f2, rows = []) {
  const builder = new ContainerBuilder().setAccentColor(accentColor)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent([`# ${title}`, description].filter(Boolean).join('\n\n')));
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
    return 'Team Management is not configured. Add TEAM_ADMIN_ROLE_ID to the environment.';
  }
  return 'You need the Team Administrator role to use this option.';
}

function teamPanel() {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('team:create').setLabel('Create Team').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('team:edit').setLabel('Manage Team').setStyle(ButtonStyle.Primary)
  );
  return container('Team Management', 'Create a team and choose its leader, or select a team to manage its members, finances, XP, and penalties.', 0x5865f2, [row]);
}

function teamPicker(teams, page = 0, notice = '') {
  const pageCount = Math.max(1, Math.ceil(teams.length / TEAM_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), pageCount - 1);
  const visible = teams.slice(safePage * TEAM_PAGE_SIZE, (safePage + 1) * TEAM_PAGE_SIZE);
  const select = new StringSelectMenuBuilder().setCustomId('team:select').setPlaceholder('Select a team to manage')
    .addOptions(visible.map(team => ({
      label: `#${team.number} ${team.name}`.slice(0, 100),
      value: String(team.number),
      description: `Team number ${team.number}`,
    })));
  const rows = [new ActionRowBuilder().addComponents(select)];
  if (pageCount > 1) rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`team:teams-page:${Math.max(0, safePage - 1)}`).setLabel('Previous').setStyle(ButtonStyle.Secondary).setDisabled(safePage === 0),
    new ButtonBuilder().setCustomId(`team:teams-page:${Math.min(pageCount - 1, safePage + 1)}`).setLabel(`Page ${safePage + 1}/${pageCount}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
    new ButtonBuilder().setCustomId(`team:teams-page:${Math.min(pageCount - 1, safePage + 1)}`).setLabel('Next').setStyle(ButtonStyle.Secondary).setDisabled(safePage === pageCount - 1)
  ));
  return container('Select a Team', [notice, 'Select the team you want to manage.'].filter(Boolean).join('\n\n'), 0x5865f2, rows);
}

function formatNumber(value) {
  return formatAmount(value);
}

function teamManagementView(team) {
  const members = team.members.length ? team.members.map(id => `- <@${id}>`).join('\n') : 'No additional members';
  const violations = (team.penaltyHistory || []).slice(-3).reverse().map(item => `- ${item.description}`);
  const summary = [
    `**Leader:** <@${team.leaderId}>`,
    `**Members (${team.members.length + 1}/${MAX_MEMBERS + 1}):**\n${members}`,
    `**Money:** ${formatNumber(team.money)}`,
    `**Laundering:** ${formatNumber(team.laundering)}`,
    `**Current XP:** ${formatNumber(team.xp)}`,
    `**Penalties recorded:** ${team.penaltyHistory?.length || 0}`,
    ...(violations.length ? [`**Recent penalties:**\n${violations.join('\n')}`] : []),
  ].join('\n');
  const actions = new StringSelectMenuBuilder().setCustomId(`team:action:${team.number}`).setPlaceholder('Choose a team action')
    .addOptions([
      { label: 'Rename Team', value: 'rename', description: 'Update the team name' },
      { label: 'Add Members', value: 'add', description: 'Add one or two members' },
      { label: 'Remove Member', value: 'remove', description: 'Select a current member to remove' },
      { label: 'Change Leader', value: 'leader', description: 'Select a current member as the new leader' },
      { label: 'Manage XP', value: 'xp', description: 'Add or remove XP' },
      { label: 'Edit Money', value: 'money', description: 'Update team money' },
      { label: 'Edit Laundering', value: 'laundering', description: 'Update the laundering amount' },
      { label: 'Record Penalty', value: 'penalty', description: 'Enter a penalty description' },
      { label: 'Delete Team', value: 'delete', description: 'Permanently delete the team and its public information message' },
    ]);
  return container(`Team #${team.number} — ${team.name}`, summary, 0x5865f2, [new ActionRowBuilder().addComponents(actions)]);
}

function deleteTeamConfirmView(team, token) {
  const members = team.members.length ? team.members.map(id => `<@${id}>`).join(', ') : 'No additional members';
  return container(`Confirm Deletion of Team #${team.number} — ${team.name}`,
    `**Leader:** <@${team.leaderId}>\n**Members:** ${members}\n\n` +
    'Are you sure you want to permanently delete this team?\n\n' +
    'This permanently deletes the team record and its data, including XP, finances, members, penalty history, and its public information message.\n\n' +
    '**This action cannot be undone.**', 0xed4245, [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`team:delete-confirm:${team.number}:${token}`).setLabel('Confirm Delete').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`team:delete-cancel:${team.number}:${token}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary),
      ),
    ]);
}

function memberPicker(team, action) {
  const title = action === 'add' ? 'Add Team Members' : action === 'remove' ? 'Remove a Team Member' : 'Choose a New Leader';
  const rows = [];
  const canSelect = action === 'add' ? team.members.length < MAX_MEMBERS : team.members.length > 0;
  if (canSelect) {
    const menu = action === 'add'
      ? new UserSelectMenuBuilder().setCustomId(`team:add:${team.number}`).setPlaceholder('Select one or two members')
        .setMinValues(1).setMaxValues(Math.min(2, MAX_MEMBERS - team.members.length))
      : new StringSelectMenuBuilder().setCustomId(`team:${action}:${team.number}`)
        .setPlaceholder(action === 'remove' ? 'Select a member to remove' : 'Select the new leader')
        .addOptions(team.members.map((id, index) => ({ label: `Member ${index + 1}`, value: id, description: `Member ${index + 1} in the list above` })));
    rows.push(new ActionRowBuilder().addComponents(menu));
  }
  rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`team:back:${team.number}`).setLabel('Back to Team').setStyle(ButtonStyle.Secondary)
  ));
  const prompt = action === 'add'
    ? team.members.length >= MAX_MEMBERS ? 'The team is full. No additional members can be added.' : 'Select one or two members. Users already in a team cannot be added.'
    : team.members.length === 0 ? 'No additional members on this team.' : 'This list includes only current team members. The current leader cannot be removed or selected here.';
  const visibleMembers = team.members.length
    ? `\n\n**Current Members:**\n${team.members.map((id, index) => `${index + 1}. <@${id}>`).join('\n')}`
    : '';
  return container(title, `${prompt}${visibleMembers}`, canSelect ? 0x5865f2 : 0xed4245, rows);
}

function xpModeView(team) {
  return container(`Team XP #${team.number}`, `**Team:** ${team.name}\n**Current XP:** ${formatNumber(team.xp)}`, 0x5865f2, [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`team:xp-add:${team.number}`).setLabel('Add XP').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`team:xp-remove:${team.number}`).setLabel('Remove XP').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`team:back:${team.number}`).setLabel('Back to Team').setStyle(ButtonStyle.Secondary)
    ),
  ]);
}

function leaderboardView(teams, page = 0) {
  const sorted = [...teams].sort((a, b) => b.xp - a.xp || a.number - b.number);
  const pageCount = Math.max(1, Math.ceil(sorted.length / LEADERBOARD_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), pageCount - 1);
  const lines = sorted.slice(safePage * LEADERBOARD_PAGE_SIZE, (safePage + 1) * LEADERBOARD_PAGE_SIZE)
    .map((team, index) => `${safePage * LEADERBOARD_PAGE_SIZE + index + 1}. **#${team.number} ${team.name}** — Leader: <@${team.leaderId}> — **${formatNumber(team.xp)} XP**`);
  const rows = [];
  if (pageCount > 1) rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`team:leaderboard-page:${Math.max(0, safePage - 1)}`).setLabel('Previous').setStyle(ButtonStyle.Secondary).setDisabled(safePage === 0),
    new ButtonBuilder().setCustomId(`team:leaderboard-page:${safePage}`).setLabel(`Page ${safePage + 1}/${pageCount}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
    new ButtonBuilder().setCustomId(`team:leaderboard-page:${Math.min(pageCount - 1, safePage + 1)}`).setLabel('Next').setStyle(ButtonStyle.Secondary).setDisabled(safePage === pageCount - 1)
  ));
  return container('Team Leaderboard', lines.length ? lines.join('\n') : 'No teams have been created yet.', 0xf1c40f, rows);
}

module.exports = {
  LEADERBOARD_PAGE_SIZE,
  TEAM_PAGE_SIZE,
  authorizationError,
  container,
  deleteTeamConfirmView,
  errorView,
  hasAdminRole,
  memberPicker,
  teamManagementView,
  teamPanel,
  teamPicker,
  v2Edit,
  v2Reply,
  leaderboardView,
  xpModeView,
};
