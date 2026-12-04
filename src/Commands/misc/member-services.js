'use strict';

const { ApplicationCommandType, MessageFlags } = require('discord.js');
const { hasAdminRole } = require('../../core/teamViews');
const { container, memberServicesPanel, v2Reply } = require('../../core/memberServicesViews');
const { getMemberPanel, saveMemberPanel } = require('../../core/memberServices');

module.exports = {
  name: 'member-services',
  description: 'Post or update the Member Services panel',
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
      return interaction.reply(v2Reply(container('Member Services', 'You need the configured administrator role to publish this panel.', 0xed4245), true));
    }
    const guildId = String(client.config.MEMBER_SERVICES_GUILD_ID || '').trim();
    const channelId = String(client.config.MEMBER_SERVICES_CHANNEL_ID || '').trim();
    if (!/^\d{15,25}$/.test(guildId) || !/^\d{15,25}$/.test(channelId)) {
      return interaction.reply(v2Reply(container('Member Services', 'Set MEMBER_SERVICES_GUILD_ID and MEMBER_SERVICES_CHANNEL_ID before publishing the panel.', 0xed4245), true));
    }
    if (!interaction.inGuild() || interaction.guildId !== guildId) {
      return interaction.reply(v2Reply(container('Member Services', 'Use this command in the configured Member Services server.', 0xed4245), true));
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isTextBased?.() || channel.guildId !== guildId || !channel.messages) {
        return interaction.editReply(v2Reply(container('Member Services', 'The configured Member Services channel is unavailable or is not a text channel.', 0xed4245), true));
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
      return interaction.editReply(v2Reply(container('Member Services Panel Ready', `The panel is available in <#${channelId}>. Running this command again will update the same panel.`), true));
    } catch (error) {
      client.logger.error('Could not post the Member Services panel:', error);
      return interaction.editReply(v2Reply(container('Member Services', 'Could not publish the panel. Check the configured channel and bot permissions.', 0xed4245), true));
    }
  },
};
