'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  TextDisplayBuilder,
} = require('discord.js');
const { sendPanelFollowUp } = require('../../core/interactionResponses');

module.exports = {
  name: 'house-panel',
  description: 'نشر لوحة تسجيل المنازل',
  cooldown: 3,
  category: 'misc',
  botPermissions: ['SendMessages'],
  userPermissions: ['SendMessages'],
  options: [],
  command: { enabled: false, aliases: [] },
  slashCommand: { enabled: true, ephemeral: false },

  async interactionExecute(client, interaction) {
    const trace = stage => client.logger.info(`[interaction-trace] /house-panel ${stage} (interaction=${interaction.id})`);
    trace('received; dispatcher permission validation passed');
    try {
      const panel = new ContainerBuilder()
      .setAccentColor(0x5865f2)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(
        '# تسجيل منزلك\n\n' +
        'لتسجيل منزلك، أرسل المعلومات التالية:\n\n' +
        '- **المنطقة:** اسم المنطقة.\n' +
        "- **اسم السيتلمنت:** اسم السيتلمنت.\n" +
        '- **رقم السيتلمنت:** رقم السيتلمنت.\n' +
        "- **الموقع:** موقع المنزل أو الإحداثيات.\n" +
        '- **الصورة (اختيارية):** ارفع صورة تظهر السيتلمنت كاملًا مع تحديد منزلك بوضوح.\n\n' +
        'الصورة اختيارية، لكنها تساعد كثيرًا في تحديد منزلك بدقة.'
      ))
      .addSeparatorComponents(new SeparatorBuilder())
      .addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('house_register')
          .setLabel('تسجيل المنزل')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('house_edit')
          .setLabel('تعديل المنزل')
          .setStyle(ButtonStyle.Secondary)
      ));
      trace('panel construction completed');

      await interaction.deferReply();
      trace('interaction acknowledged with deferReply');
      const message = await sendPanelFollowUp(interaction, { components: [panel], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }, 'جارٍ تجهيز لوحة تسجيل المنازل.');
      trace(`panel follow-up sent (message=${message.id})`);
    } catch (error) {
      client.logger.error(`[interaction-trace] /house-panel failed (interaction=${interaction.id}):`, error);
      throw error;
    }
  },
};
