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
  description: 'نشر لوحة تسجيل المنازل | Post the House Registration panel',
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
        '# سجل منزلك | Register Your House\n\n' +
        'لتسجيل منزلك، أرسل المعلومات التالية | To register your house, provide the following information:\n\n' +
        '- **المنطقة | District:** اسم منطقتك | Your district name.\n' +
        '- **اسم المستوطنة | Settlement Name:** اسم مستوطنتك | Your settlement name.\n' +
        '- **رقم المستوطنة | Settlement Number:** رقم المستوطنة | Your settlement number.\n' +
        '- **الموقع | Location:** موقع منزلك أو إحداثياته | Your house location or coordinates.\n' +
        '- **الصورة (اختياري) | Screenshot (Optional):** ارفع صورة للمستوطنة كاملة مع تحديد منزلك بوضوح | Upload a screenshot of the entire settlement with your house clearly marked.\n\n' +
        'الصورة اختيارية، لكن يُنصح بها بشدة للمساعدة في تحديد منزلك بدقة | A screenshot is optional, but highly recommended to identify your house accurately.'
      ))
      .addSeparatorComponents(new SeparatorBuilder())
      .addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('house_register')
          .setLabel('تسجيل المنزل | Register House')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('house_edit')
          .setLabel('تعديل البيانات | Edit Information')
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId('house_delete')
          .setLabel('حذف منزل | Delete House')
          .setStyle(ButtonStyle.Secondary)
      ));
      trace('panel construction completed');

      await interaction.deferReply();
      trace('interaction acknowledged with deferReply');
      const message = await sendPanelFollowUp(interaction, { components: [panel], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }, 'جارٍ تجهيز لوحة تسجيل المنازل | Preparing the House Registration panel.');
      trace(`panel follow-up sent (message=${message.id})`);
    } catch (error) {
      client.logger.error(`[interaction-trace] /house-panel failed (interaction=${interaction.id}):`, error);
      throw error;
    }
  },
};
