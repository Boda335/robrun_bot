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
      return interaction.reply({ content: 'لديك منزل مسجل بالفعل.', flags: MessageFlags.Ephemeral });
    }

    const modal = new ModalBuilder()
      .setCustomId('house_submit')
      .setTitle('تسجيل منزلك')
      .addLabelComponents(
        textField('المنطقة', 'house_district'),
        textField('اسم السيتلمنت', 'house_settlement_name'),
        textField('رقم السيتلمنت', 'house_settlement_number', 20),
        textField('الموقع أو الإحداثيات', 'house_location', 200),
        new LabelBuilder()
          .setLabel('الصورة (اختيارية)')
          .setDescription('PNG أو JPG أو GIF أو WebP، بحد أقصى 8 ميجابايت.')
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
