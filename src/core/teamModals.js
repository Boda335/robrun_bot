'use strict';

const { LabelBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');

function nameModal(customId, title, value = '') {
  const input = new TextInputBuilder().setCustomId('team_name').setStyle(TextInputStyle.Short)
    .setRequired(true).setMinLength(2).setMaxLength(50);
  if (value) input.setValue(value);
  return new ModalBuilder().setCustomId(customId).setTitle(title)
    .addLabelComponents(new LabelBuilder().setLabel('اسم الفريق').setTextInputComponent(input));
}

function financialModal(customId, kind) {
  const penalty = kind === 'penalty';
  const label = penalty ? 'وصف المخالفة' : kind.startsWith('xp-') ? 'عدد النقاط' : kind === 'money' ? 'مبلغ الأموال' : 'مبلغ غسيل الأموال';
  const input = new TextInputBuilder().setCustomId(penalty ? 'penalty_description' : 'team_amount')
    .setStyle(penalty ? TextInputStyle.Paragraph : TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(penalty ? 500 : 32)
    .setPlaceholder(penalty ? 'اكتب وصفًا واضحًا للمخالفة' : kind.startsWith('xp-') ? 'مثال: 100' : 'مثال: 500k أو 1.5m');
  return new ModalBuilder().setCustomId(customId)
    .setTitle(penalty ? 'تسجيل مخالفة' : kind.startsWith('xp-') ? (kind === 'xp-add' ? 'إضافة نقاط للفريق' : 'خصم نقاط من الفريق') : `تعديل ${label}`)
    .addLabelComponents(new LabelBuilder().setLabel(label).setTextInputComponent(input));
}

module.exports = { nameModal, financialModal };
