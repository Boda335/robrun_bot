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
  return container('إدارة الفرق', message, 0xed4245);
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
    return 'إدارة الفرق غير مُعدّة بعد. أضف TEAM_ADMIN_ROLE_ID إلى ملف البيئة.';
  }
  return 'تحتاج إلى رتبة إدارة الفرق لاستخدام هذا الخيار.';
}

function teamPanel() {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('team:create').setLabel('إنشاء فريق').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('team:edit').setLabel('إدارة فريق').setStyle(ButtonStyle.Primary)
  );
  return container('إدارة الفرق', 'أنشئ فريقًا وحدد قائده، أو اختر فريقًا لإدارة أعضائه وأمواله ونقاطه ومخالفاته.', 0x5865f2, [row]);
}

function teamPicker(teams, page = 0, notice = '') {
  const pageCount = Math.max(1, Math.ceil(teams.length / TEAM_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), pageCount - 1);
  const visible = teams.slice(safePage * TEAM_PAGE_SIZE, (safePage + 1) * TEAM_PAGE_SIZE);
  const select = new StringSelectMenuBuilder().setCustomId('team:select').setPlaceholder('اختر فريقًا لإدارته')
    .addOptions(visible.map(team => ({
      label: `#${team.number} ${team.name}`.slice(0, 100),
      value: String(team.number),
      description: `رقم الفريق ${team.number}`,
    })));
  const rows = [new ActionRowBuilder().addComponents(select)];
  if (pageCount > 1) rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`team:teams-page:${Math.max(0, safePage - 1)}`).setLabel('السابق').setStyle(ButtonStyle.Secondary).setDisabled(safePage === 0),
    new ButtonBuilder().setCustomId(`team:teams-page:${Math.min(pageCount - 1, safePage + 1)}`).setLabel(`صفحة ${safePage + 1}/${pageCount}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
    new ButtonBuilder().setCustomId(`team:teams-page:${Math.min(pageCount - 1, safePage + 1)}`).setLabel('التالي').setStyle(ButtonStyle.Secondary).setDisabled(safePage === pageCount - 1)
  ));
  return container('اختر فريقًا', [notice, 'حدد الفريق الذي تريد إدارته.'].filter(Boolean).join('\n\n'), 0x5865f2, rows);
}

function formatNumber(value) {
  return formatAmount(value);
}

function teamManagementView(team) {
  const members = team.members.length ? team.members.map(id => `- <@${id}>`).join('\n') : 'لا يوجد أعضاء إضافيون';
  const violations = (team.penaltyHistory || []).slice(-3).reverse().map(item => `- ${item.description}`);
  const summary = [
    `**القائد:** <@${team.leaderId}>`,
    `**الأعضاء (${team.members.length + 1}/${MAX_MEMBERS + 1}):**\n${members}`,
    `**الأموال:** ${formatNumber(team.money)}`,
    `**غسيل الأموال:** ${formatNumber(team.laundering)}`,
    `**النقاط الحالية:** ${formatNumber(team.xp)}`,
    `**المخالفات المسجلة:** ${team.penaltyHistory?.length || 0}`,
    ...(violations.length ? [`**أحدث المخالفات:**\n${violations.join('\n')}`] : []),
  ].join('\n');
  const actions = new StringSelectMenuBuilder().setCustomId(`team:action:${team.number}`).setPlaceholder('اختر إجراءً للفريق')
    .addOptions([
      { label: 'تغيير اسم الفريق', value: 'rename', description: 'تعديل اسم الفريق' },
      { label: 'إضافة أعضاء', value: 'add', description: 'إضافة عضو أو عضوين' },
      { label: 'إزالة عضو', value: 'remove', description: 'اختر عضوًا حاليًا لإزالته' },
      { label: 'تغيير القائد', value: 'leader', description: 'اختر عضوًا حاليًا ليصبح القائد' },
      { label: 'إدارة النقاط', value: 'xp', description: 'إضافة النقاط أو خصمها' },
      { label: 'تعديل الأموال', value: 'money', description: 'تحديث أموال الفريق' },
      { label: 'تعديل غسيل الأموال', value: 'laundering', description: 'تحديث قيمة غسيل الأموال' },
      { label: 'تسجيل مخالفة', value: 'penalty', description: 'اكتب وصف المخالفة' },
      { label: 'حذف الفريق', value: 'delete', description: 'حذف الفريق نهائيًا مع بياناته ورسالة معلوماته' },
    ]);
  return container(`الفريق #${team.number} — ${team.name}`, summary, 0x5865f2, [new ActionRowBuilder().addComponents(actions)]);
}

function deleteTeamConfirmView(team, token) {
  const members = team.members.length ? team.members.map(id => `<@${id}>`).join(', ') : 'لا يوجد أعضاء إضافيون';
  return container(`تأكيد حذف الفريق #${team.number} — ${team.name}`,
    `**القائد:** <@${team.leaderId}>\n**الأعضاء:** ${members}\n\n` +
    'هل تريد حذف هذا الفريق نهائيًا؟\n\n' +
    'سيؤدي هذا الإجراء إلى حذف سجل الفريق وكل بياناته، بما فيها النقاط والأموال والأعضاء وسجل المخالفات، وإزالة رسالة معلومات الفريق العامة.\n\n' +
    '**لا يمكن التراجع عن هذا الإجراء.**', 0xed4245, [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`team:delete-confirm:${team.number}:${token}`).setLabel('تأكيد الحذف').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`team:delete-cancel:${team.number}:${token}`).setLabel('إلغاء').setStyle(ButtonStyle.Secondary),
      ),
    ]);
}

function memberPicker(team, action) {
  const title = action === 'add' ? 'إضافة أعضاء للفريق' : action === 'remove' ? 'إزالة عضو من الفريق' : 'اختيار قائد جديد';
  const rows = [];
  const canSelect = action === 'add' ? team.members.length < MAX_MEMBERS : team.members.length > 0;
  if (canSelect) {
    const menu = action === 'add'
      ? new UserSelectMenuBuilder().setCustomId(`team:add:${team.number}`).setPlaceholder('اختر عضوًا أو عضوين')
        .setMinValues(1).setMaxValues(Math.min(2, MAX_MEMBERS - team.members.length))
      : new StringSelectMenuBuilder().setCustomId(`team:${action}:${team.number}`)
        .setPlaceholder(action === 'remove' ? 'اختر عضوًا لإزالته' : 'اختر القائد الجديد')
        .addOptions(team.members.map((id, index) => ({ label: `العضو ${index + 1}`, value: id, description: `العضو رقم ${index + 1} في القائمة أعلاه` })));
    rows.push(new ActionRowBuilder().addComponents(menu));
  }
  rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`team:back:${team.number}`).setLabel('العودة للفريق').setStyle(ButtonStyle.Secondary)
  ));
  const prompt = action === 'add'
    ? team.members.length >= MAX_MEMBERS ? 'الفريق ممتلئ ولا يمكن إضافة أعضاء آخرين.' : 'يمكنك اختيار عضو أو عضوين. لا يمكن إضافة عضو موجود مسبقًا أو ينتمي لفريق آخر.'
    : team.members.length === 0 ? 'لا يوجد أعضاء إضافيون في هذا الفريق.' : 'القائمة تعرض أعضاء هذا الفريق فقط. القائد الحالي غير متاح للإزالة أو التغيير.';
  const visibleMembers = team.members.length
    ? `\n\n**الأعضاء الحاليون:**\n${team.members.map((id, index) => `${index + 1}. <@${id}>`).join('\n')}`
    : '';
  return container(title, `${prompt}${visibleMembers}`, canSelect ? 0x5865f2 : 0xed4245, rows);
}

function xpModeView(team) {
  return container(`نقاط الفريق #${team.number}`, `**الفريق:** ${team.name}\n**النقاط الحالية:** ${formatNumber(team.xp)}`, 0x5865f2, [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`team:xp-add:${team.number}`).setLabel('إضافة نقاط').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`team:xp-remove:${team.number}`).setLabel('خصم نقاط').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`team:back:${team.number}`).setLabel('العودة للفريق').setStyle(ButtonStyle.Secondary)
    ),
  ]);
}

function leaderboardView(teams, page = 0) {
  const sorted = [...teams].sort((a, b) => b.xp - a.xp || a.number - b.number);
  const pageCount = Math.max(1, Math.ceil(sorted.length / LEADERBOARD_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), pageCount - 1);
  const lines = sorted.slice(safePage * LEADERBOARD_PAGE_SIZE, (safePage + 1) * LEADERBOARD_PAGE_SIZE)
    .map((team, index) => `${safePage * LEADERBOARD_PAGE_SIZE + index + 1}. **#${team.number} ${team.name}** — القائد: <@${team.leaderId}> — **${formatNumber(team.xp)} نقطة**`);
  const rows = [];
  if (pageCount > 1) rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`team:leaderboard-page:${Math.max(0, safePage - 1)}`).setLabel('السابق').setStyle(ButtonStyle.Secondary).setDisabled(safePage === 0),
    new ButtonBuilder().setCustomId(`team:leaderboard-page:${safePage}`).setLabel(`صفحة ${safePage + 1}/${pageCount}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
    new ButtonBuilder().setCustomId(`team:leaderboard-page:${Math.min(pageCount - 1, safePage + 1)}`).setLabel('التالي').setStyle(ButtonStyle.Secondary).setDisabled(safePage === pageCount - 1)
  ));
  return container('لوحة صدارة الفرق', lines.length ? lines.join('\n') : 'لم يتم إنشاء أي فريق بعد.', 0xf1c40f, rows);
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
