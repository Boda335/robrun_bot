'use strict';

const { LabelBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');

function nameModal(customId, title, value = '') {
  const input = new TextInputBuilder().setCustomId('team_name').setStyle(TextInputStyle.Short)
    .setRequired(true).setMinLength(2).setMaxLength(50);
  if (value) input.setValue(value);
  return new ModalBuilder().setCustomId(customId).setTitle(title)
    .addLabelComponents(new LabelBuilder().setLabel('Team name').setTextInputComponent(input));
}

function financialModal(customId, kind) {
  const penalty = kind === 'penalty';
  const label = penalty ? 'Penalty description' : kind.startsWith('xp-') ? 'XP amount' : kind === 'money' ? 'Money amount' : 'Laundering amount';
  const input = new TextInputBuilder().setCustomId(penalty ? 'penalty_description' : 'team_amount')
    .setStyle(penalty ? TextInputStyle.Paragraph : TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(penalty ? 500 : 32)
    .setPlaceholder(penalty ? 'Enter a clear description of the penalty' : kind.startsWith('xp-') ? 'Example: 100' : 'Example: 500k or 1.5m');
  return new ModalBuilder().setCustomId(customId)
    .setTitle(penalty ? 'Record Penalty' : kind.startsWith('xp-') ? (kind === 'xp-add' ? 'Add Team XP' : 'Remove Team XP') : `Edit ${label}`)
    .addLabelComponents(new LabelBuilder().setLabel(label).setTextInputComponent(input));
}

module.exports = { nameModal, financialModal };
