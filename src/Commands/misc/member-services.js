'use strict';

const { ApplicationCommandType, MessageFlags } = require('discord.js');
const { hasAdminRole } = require('../../core/teamViews');
const { container, memberServicesPanel, v2Reply } = require('../../core/memberServicesViews');
const { getMemberPanel, saveMemberPanel } = require('../../core/memberServices');

module.exports = {
  name: 'member-services',
  description: 'نشر لوحة خدمات الأعضاء أو تحديثها',
  cooldown: 3,
  category: 'misc',
  botPermissions: ['SendMessages'],
  userPermissions: [],
  type: ApplicationCommandType.ChatInput,
  options: [],
  command: { enabled: false, aliases: [] },
  slashCommand: { enabled: true, ephemeral: true },

  async interactionExecute(client, interaction) {
    if (!hasAdminRole(interaction, client)) {
      return interaction.reply(v2Reply(container('خدمات الأعضاء', 'تحتاج إلى رتبة الإدارة المحددة لنشر هذه اللوحة.', 0xed4245), true));
    }
    const guildId = String(client.config.MEMBER_SERVICES_GUILD_ID || '').trim();
    const channelId = String(client.config.MEMBER_SERVICES_CHANNEL_ID || '').trim();
    if (!/^\d{15,25}$/.test(guildId) || !/^\d{15,25}$/.test(channelId)) {
      return interaction.reply(v2Reply(container('خدمات الأعضاء', 'اضبط MEMBER_SERVICES_GUILD_ID وMEMBER_SERVICES_CHANNEL_ID قبل نشر اللوحة.', 0xed4245), true));
    }
    if (!interaction.inGuild() || interaction.guildId !== guildId) {
      return interaction.reply(v2Reply(container('خدمات الأعضاء', 'استخدم هذا الأمر في خادم خدمات الأعضاء المحدد.', 0xed4245), true));
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isTextBased?.() || channel.guildId !== guildId || !channel.messages) {
        return interaction.editReply(v2Reply(container('خدمات الأعضاء', 'قناة خدمات الأعضاء المحددة غير متاحة أو ليست قناة نصية.', 0xed4245), true));
      }
      const saved = await getMemberPanel(client);
      let message = null;
      if (saved?.guildId === guildId && saved.channelId === channelId && saved.messageId) {
        message = await channel.messages.fetch(saved.messageId).catch(() => null);
      }
      if (message?.author?.id === client.user.id) {
        await message.edit({ components: [memberServicesPanel()], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
      } else {
        message = await channel.send({ components: [memberServicesPanel()], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
      }
      await saveMemberPanel(client, guildId, channelId, message.id);
      return interaction.editReply(v2Reply(container('لوحة خدمات الأعضاء جاهزة', `اللوحة متاحة في <#${channelId}>. سيُحدّث هذا الأمر اللوحة نفسها عند تشغيله مجددًا.`), true));
    } catch (error) {
      client.logger.error('Could not post the Member Services panel:', error);
      return interaction.editReply(v2Reply(container('خدمات الأعضاء', 'تعذر نشر اللوحة. تحقق من القناة المحددة وصلاحيات البوت.', 0xed4245), true));
    }
  },
};
