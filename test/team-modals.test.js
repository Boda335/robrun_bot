const { financialModal, nameModal } = require('../src/core/teamModals');

describe('team modal component payloads', () => {
  it.each(['money', 'laundering', 'xp-add', 'xp-remove', 'penalty'])('serializes the %s input with its label on the outer Label component', kind => {
    const modal = financialModal(`team:${kind}:1`, kind).toJSON();
    const label = modal.components[0];
    expect(label.type).toBe(18);
    expect(label.label).toBeTruthy();
    expect(label.component.type).toBe(4);
    expect(label.component.label).toBeUndefined();
  });

  it('keeps the team name input under a single outer label', () => {
    const modal = nameModal('team:create-name', 'Create Team').toJSON();
    expect(modal.components[0].type).toBe(18);
    expect(modal.components[0].component.label).toBeUndefined();
  });
});
