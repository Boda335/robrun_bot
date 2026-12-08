'use strict';

const {
  FileUploadBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { getTable } = require('../../core/databaseTables');

function textField(label, customId, maxLength = 100) {
  return new LabelBuilder()
    .setLabel(label)
    .setTextInputComponent(new TextInputBuilder()
      .setCustomId(customId)
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(maxLength));
}

module.exports = {
  name: 'house_register',
  enabled: true,
  botPermissions: [],
  userPermissions: [],

  async action(client, interaction) {
    const table = await getTable(client, 'houses');
    if (await table.has(interaction.user.id)) {
      return interaction.reply({ content: 'لديك منزل مسجل بالفعل | You already have a registered house.', flags: MessageFlags.Ephemeral });
    }

    const modal = new ModalBuilder()
      .setCustomId('house_submit')
      .setTitle('تسجيل منزلك | Register Your House')
      .addLabelComponents(
        textField('المنطقة | District', 'house_district'),
        textField('اسم الكومباوند | Settlement Name', 'house_settlement_name'),
        textField('رقم الوحدة | Settlement Number', 'house_settlement_number', 20),
        textField('الموقع | Location', 'house_location', 200),
        new LabelBuilder()
          .setLabel('رفع صورة (اختياري) | Screenshot (Optional)')
          .setDescription('PNG أو JPG أو GIF أو WebP، بحد أقصى 8 ميجابايت | PNG, JPG, GIF, or WebP, up to 8 MB.')
          .setFileUploadComponent(new FileUploadBuilder()
            .setCustomId('house_screenshot')
            .setMinValues(0)
            .setMaxValues(1)
            .setRequired(false)
            .setFileTypes('image'))
      );

    await interaction.showModal(modal);
  },
};
