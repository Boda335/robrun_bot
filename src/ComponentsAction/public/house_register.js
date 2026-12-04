'use strict';

const {
  FileUploadBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');

function textField(label, customId, maxLength = 100) {
  return new LabelBuilder()
    .setLabel(label)
    .setTextInputComponent(new TextInputBuilder()
      .setCustomId(customId)
      .setStyle(TextInputStyle.Short)
      .setPlaceholder(label)
      .setRequired(true)
      .setMaxLength(maxLength));
}

module.exports = {
  name: 'house_register',
  enabled: true,
  botPermissions: [],
  userPermissions: [],

  async action(client, interaction) {
    const table = client.table('houses');
    if (await table.has(interaction.user.id)) {
      return interaction.reply({ content: 'You already have a registered house | لديك منزل مسجل بالفعل.', flags: MessageFlags.Ephemeral });
    }

    const modal = new ModalBuilder()
      .setCustomId('house_submit')
      .setTitle('Register House | تسجيل المنزل')
      .addLabelComponents(
        textField('District | المنطقة', 'house_district'),
        textField('Settlement Name | اسم السيتلمنت', 'house_settlement_name'),
        textField('Settlement Number | رقم السيتلمنت', 'house_settlement_number', 20),
        textField('House Location | موقع البيت', 'house_location', 200),
        new LabelBuilder()
          .setLabel('Screenshot (Optional) | صورة (اختيارية)')
          .setDescription('Upload PNG, JPG, GIF, or WebP up to 8 MB | ارفع PNG أو JPG أو GIF أو WebP حتى 8 ميجابايت.')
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
