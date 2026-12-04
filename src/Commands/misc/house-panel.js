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
  description: 'House registration and editing panel | لوحة تسجيل وتعديل المنازل',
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
          '# Register Your House | سجّل منزلك\n\n' +
        'Provide the following information to register your house | لتسجيل منزلك، أرسل المعلومات التالية:\n\n' +
        '- **District | المنطقة:** Your district name | اسم المنطقة.\n' +
        '- **Settlement Name | اسم السيتلمنت:** Your settlement name | اسم السيتلمنت.\n' +
        '- **Settlement Number | رقم السيتلمنت:** Your settlement number | رقم السيتلمنت.\n' +
        '- **House Location | موقع البيت:** The location or coordinates of your house | موقع المنزل أو إحداثياته.\n' +
        '- **Screenshot (Optional) | الصورة (اختيارية):** Upload the whole settlement with your house clearly marked | ارفع صورة للسيتلمنت كاملًا مع تحديد منزلك بوضوح.\n\n' +
        'A screenshot is optional but highly recommended to identify your house accurately | الصورة اختيارية لكنها موصى بها لتحديد منزلك بدقة.'
      ))
      .addSeparatorComponents(new SeparatorBuilder())
      .addActionRowComponents(new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('house_register')
          .setLabel('Register | تسجيل المنزل')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('house_edit')
          .setLabel('Edit | تعديل المنزل')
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
