'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {
  ComponentType,
  MessageFlags,
  MessagePayload,
} = require('discord.js');
const { ROOT_DIR } = require('../src/core/paths');
const { removeScreenshot } = require('../src/core/houseRegistration');
const editHouse = require('../src/ComponentsAction/public/house_edit');
const editSubmit = require('../src/ComponentsAction/public/house_edit_submit');
const removeScreenshotHandler = require('../src/ComponentsAction/public/house_remove_screenshot');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP7sAAAAASUVORK5CYII=', 'base64');

function makeClient(ownerId, house) {
  const records = new Map(house ? [[ownerId, house]] : []);
  const set = vi.fn(async (key, value) => {
    records.set(key, value);
    return true;
  });

  const table = {
    async get(key) { return records.get(key); },
    async set(key, value) { return set(key, value); },
    async delete(key) { records.delete(key); return true; },
    async has(key) { return records.has(key); },
    async all() { return [...records].map(([key, value]) => ({ key, value })); },
  };
  const db = { driver: { constructor: { name: 'MemoryDriver' } }, options: {}, table: async () => table };
  return {
    records,
    set,
    client: {
      db,
      table: () => table,
      logger: { error: vi.fn(), warn: vi.fn() },
    },
  };
}

function makeEditInteraction(ownerId, values, attachment = null) {
  let editPayload;
  let deferOptions;
  return {
    interaction: {
      user: { id: ownerId },
      deferReply: async options => { deferOptions = options; },
      editReply: async payload => { editPayload = payload; },
      fields: {
        getTextInputValue: customId => values[customId],
        getUploadedFiles: customId => {
          expect(customId).toBe('house_edit_screenshot');
          return attachment ? { first: () => attachment } : null;
        },
      },
    },
    get editPayload() { return editPayload; },
    get deferOptions() { return deferOptions; },
  };
}

function values() {
  return {
    house_edit_district: 'West',
    house_edit_settlement_name: 'Cedar',
    house_edit_settlement_number: '24',
    house_edit_location: '8, 9',
  };
}

function house(ownerId, screenshot = null) {
  return {
    ownerId,
    district: 'North',
    settlementName: 'Pine',
    settlementNumber: 12,
    location: '4, 5',
    screenshot,
    createdAt: new Date('2025-01-01T00:00:00.000Z'),
  };
}

const ownerId = () => `house-edit-${Date.now()}-${Math.random().toString(36).slice(2)}`;

describe('house_edit modal', () => {
  it.each([null, 'data/house-screenshots/existing.png'])(
    'serializes prefilled fields and optional upload when screenshot is %s',
    async screenshot => {
      const id = ownerId();
      const db = makeClient(id, house(id, screenshot));
      let modalPayload;

      await editHouse.action(db.client, {
        user: { id },
        async showModal(modal) { modalPayload = modal.toJSON(); },
        async reply() {},
      });

      const labels = modalPayload.components;
      expect(labels.slice(0, 4).map(label => label.component.value)).toEqual([
        'North', 'Pine', '12', '4, 5',
      ]);
      expect(labels[4].component.type).toBe(ComponentType.FileUpload);
      expect(labels[4].component.required).toBe(false);
      expect(labels[4].description.length).toBeLessThanOrEqual(100);
      if (screenshot) expect(labels[4].description).toContain('Current image saved');
    }
  );
});

describe('house_edit_submit', () => {
  it('edits text fields only and emits a flagged Components V2 response', async () => {
    const id = ownerId();
    const original = house(id);
    const db = makeClient(id, original);
    const ctx = makeEditInteraction(id, values());

    await editSubmit.action(db.client, ctx.interaction);

    expect(db.records.get(id)).toMatchObject({
      ownerId: id,
      district: 'West',
      settlementName: 'Cedar',
      settlementNumber: 24,
      location: '8, 9',
      screenshot: null,
      createdAt: original.createdAt,
    });
    expect(ctx.deferOptions.flags).toBe(MessageFlags.Ephemeral);
    expect(ctx.editPayload.flags).toBe(MessageFlags.IsComponentsV2);

    const target = { client: { options: { jsonTransformer: value => value, allowedMentions: {}, enforceNonce: false } } };
    const serialized = MessagePayload.create(target, ctx.editPayload).resolveBody().body;
    expect(serialized.flags).toBe(MessageFlags.IsComponentsV2);
    expect(serialized.components[0].type).toBe(ComponentType.Container);
    expect(serialized.components[0].components.map(component => component.type)).toEqual([ComponentType.TextDisplay]);
  });

  it('stores a new screenshot before writing the updated house record', async () => {
    const id = ownerId();
    const db = makeClient(id, house(id, 'data/house-screenshots/previous.png'));
    db.set.mockImplementationOnce(async (key, record) => {
      expect(record.screenshot).toMatch(/^data\/house-screenshots\//);
      await fs.access(path.join(ROOT_DIR, record.screenshot));
      db.records.set(key, record);
      return true;
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(png, { headers: { 'content-type': 'image/png' } }));
    const ctx = makeEditInteraction(id, values(), {
      id: `upload-${Math.random().toString(36).slice(2)}`,
      url: 'https://cdn.discordapp.com/attachments/test/image.png',
      size: png.length,
      contentType: 'image/png',
    });

    try {
      await editSubmit.action(db.client, ctx.interaction);
      const saved = db.records.get(id);
      expect(fetchSpy).toHaveBeenCalledOnce();
      expect(saved.screenshot).not.toBe('data/house-screenshots/previous.png');
      await fs.access(path.join(ROOT_DIR, saved.screenshot));
      expect(ctx.editPayload.flags).toBe(MessageFlags.IsComponentsV2);
      expect(ctx.editPayload.components[0].toJSON().components.map(component => component.type)).toEqual([
        ComponentType.TextDisplay,
        ComponentType.ActionRow,
      ]);
      await removeScreenshot(saved.screenshot);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('preserves the existing screenshot when no new file is uploaded', async () => {
    const id = ownerId();
    const screenshot = 'data/house-screenshots/keep-existing.png';
    const db = makeClient(id, house(id, screenshot));
    const ctx = makeEditInteraction(id, values());

    await editSubmit.action(db.client, ctx.interaction);

    expect(db.records.get(id).screenshot).toBe(screenshot);
    expect(ctx.editPayload.components[0].toJSON().components[1].components[0].custom_id).toBe('house_remove_screenshot');
  });

  it('removes an existing screenshot for the interaction user', async () => {
    const id = ownerId();
    const relativePath = `data/house-screenshots/${id}.png`;
    const absolutePath = path.join(ROOT_DIR, relativePath);
    await fs.mkdir(path.dirname(absolutePath), { recursive: true });
    await fs.writeFile(absolutePath, png);
    const db = makeClient(id, house(id, relativePath));
    let reply;

    await removeScreenshotHandler.action(db.client, {
      user: { id },
      deferReply: async () => {},
      editReply: async payload => { reply = payload; },
    });

    expect(db.records.get(id).screenshot).toBeNull();
    await expect(fs.access(absolutePath)).rejects.toThrow();
    expect(reply.content).toContain('The image was removed');
  });
});
