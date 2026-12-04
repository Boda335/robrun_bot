'use strict';

const { Locale } = require('discord.js');
const { I18nManager } = require('../src/core/i18n');

describe('Discord command localization keys', () => {
  it('maps internal language IDs to supported Discord locale values', () => {
    const i18n = new I18nManager('ar');
    const localizations = i18n.getLocalizations('commands.help.description');
    expect(localizations['en-US']).toBeTruthy();
    expect(localizations.fr).toBeTruthy();
    expect(localizations.en).toBeUndefined();
    for (const locale of Object.keys(localizations)) expect(Object.values(Locale)).toContain(locale);
  });
});
