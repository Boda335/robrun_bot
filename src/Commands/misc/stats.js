'use strict';

const { ApplicationCommandType, ContainerBuilder, MessageFlags, TextDisplayBuilder } = require('discord.js');
const formatBytes = require('../../functions/formatBytes');
const os = require('systeminformation');
const pkg = require('../../../package.json');
const { version } = require('discord.js');
const { Logger } = require('../../core/logger');
const ms = require('ms');
const i18nManager = require('@base/i18n.js');
const { sendPanelFollowUp } = require('../../core/interactionResponses');

module.exports = {
  name: 'botinfo',
  description: 'View bot statistics',
  cooldown: ms('1m'),
  category: 'misc',
  botPermissions: ['SendMessages'],
  userPermissions: ['SendMessages'],
  type: ApplicationCommandType.ChatInput,
  options: [],
  dmonly: false,
  userInstall: false,
  command: { enabled: false, aliases: ['stats', 'statistics', 'info'], minArgsCount: 0 },
  slashCommand: { enabled: false, ephemeral: true },

  async msgExecute(client, message) {
    const i18n = await i18nManager.getForUser(message.author.id);
    const panel = await getBotStats(client, message.guild, message.author, i18n);
    await message.channel.send({ components: [panel], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
  },

  async interactionExecute(client, interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const i18n = await i18nManager.getForUser(interaction.user.id);
    const panel = await getBotStats(client, interaction.guild, interaction.user, i18n);
    await sendPanelFollowUp(interaction, { components: [panel], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral, allowedMentions: { parse: [] } }, 'Preparing bot information.');
  },
};

async function getBotStats(client, guild, user, i18n) {
  try {
    const [memory, cpu, currentLoad, osInfo] = await Promise.all([os.mem(), os.cpu(), os.currentLoad(), os.osInfo()]);
    const lines = [
      `**${i18n.t('stats.memory')}:** ${formatBytes(memory.used)} / ${formatBytes(memory.total)}`,
      `**${i18n.t('stats.uptime')}:** <t:${Math.floor((Date.now() - client.uptime) / 1000)}:R>`,
      `**${i18n.t('stats.version')}:** ${pkg.version}`,
      `**${i18n.t('stats.servers')}:** ${client.guilds.cache.size.toLocaleString('ar')}`,
      `**${i18n.t('stats.users')}:** ${client.guilds.cache.reduce((total, item) => total + item.memberCount, 0).toLocaleString('ar')}`,
      `**${i18n.t('stats.channels')}:** ${client.channels.cache.size.toLocaleString('ar')}`,
      `**${i18n.t('stats.discordjs')}:** v${version}`,
      `**${i18n.t('stats.node')}:** ${process.version}`,
      `**${i18n.t('stats.ping')}:** ${client.ws.ping}ms`,
      `**${i18n.t('stats.cpuUsage')}:** ${Math.floor(currentLoad.currentLoad)}%`,
      `**${i18n.t('stats.arch')}:** ${osInfo.arch}`,
      `**${i18n.t('stats.platform')}:** ${osInfo.platform}`,
      `**${i18n.t('stats.cpu')}:** ${cpu.brand}`,
      `**Requested by:** ${user}`,
    ];
    return new ContainerBuilder().setAccentColor(0x5865f2)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`# ${i18n.t('stats.title')}\n\n${lines.join('\n')}`));
  } catch (error) {
    Logger.error('Could not load bot statistics:', error);
    return new ContainerBuilder().setAccentColor(0xed4245)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(i18n.t('stats.unavailable')));
  }
}
