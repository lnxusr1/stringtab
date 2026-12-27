/**
 * RemoteRepository (songs API) tests (P2.4; 03 SY-1, 02 §Backend
 * list/get/create/update/delete shapes).
 *
 * The API client is a hand-rolled recorder — request shapes and
 * response validation are what's under test here.
 */

import { describe, expect, it } from 'vitest';
import { createRemoteRepository } from './remoteRepository';
import { ApiError, createApiClient, type ApiClient } from './api';
import { songFixture, testDocument } from '../sync/fakes';

interface RecordedCall {
  readonly method: string;
  readonly url: string;
  readonly body?: unknown;
}

function recordingClient(
  response: Response | ((call: RecordedCall) => Response),
): {
  api: ApiClient;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const api = createApiClient({
    baseUrl: 'http://test.local/api',
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      const call: RecordedCall = {
        method: String(init?.method ?? 'GET'),
        url: String(url),
        ...(init?.body !== undefined
          ? { body: JSON.parse(String(init.body)) as unknown }
          : {}),
      };
      calls.push(call);
      return typeof response === 'function' ? response(call) : response;
    }) as unknown as typeof fetch,
  });
  return { api, calls };
}

describe('createRemoteRepository', () => {
  it('listSongs parses the {songs: [...]} envelope', async () => {
    const { api, calls } = recordingClient(
      new Response(
        JSON.stringify({
          songs: [
            {
              id: 'a',
              title: 'A',
              artist: null,
              updatedAt: '2026-01-01T00:00:00.000Z',
              version: 1,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const remote = createRemoteRepository(api);

    const items = await remote.listSongs();

    expect(items).toHaveLength(1);
    expect(items[0].id).toBe('a');
    expect(calls[0].url).toBe('http://test.local/api/songs');
  });

  it('listDeltaSince sends the encoded since marker (inclusive boundary per 02)', async () => {
    const { api, calls } = recordingClient(
      new Response(JSON.stringify({ songs: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const remote = createRemoteRepository(api);

    await remote.listDeltaSince('2026-01-01T00:00:00.000Z');

    expect(calls[0].url).toContain('/api/songs?since=');
    expect(decodeURIComponent(calls[0].url.split('since=')[1])).toBe(
      '2026-01-01T00:00:00.000Z',
    );
  });

  it('rejects a list response without the envelope', async () => {
    const { api } = recordingClient(
      new Response(JSON.stringify({ nope: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const remote = createRemoteRepository(api);

    const error = await remote.listSongs().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('invalid_response');
  });

  it('getSong validates the publicSong shape (document.tracks required)', async () => {
    const { api } = recordingClient(
      new Response(
        JSON.stringify({ id: 'a', title: 'A', version: 1, updatedAt: 'x' }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    );
    const remote = createRemoteRepository(api);

    const error = await remote.getSong('a').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('invalid_response');
  });

  it('createSong sends the client UUID + document (03 SY-1/SY-6)', async () => {
    const song = songFixture('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const { api, calls } = recordingClient(
      new Response(JSON.stringify(song), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const remote = createRemoteRepository(api);

    const created = await remote.createSong({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      title: 'T',
      document: testDocument(),
    });

    expect(created.version).toBe(1);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url).toBe('http://test.local/api/songs');
    expect((calls[0].body as Record<string, unknown>).id).toBe(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    );
    // Absent artist/album are NOT sent (the server derives/omits).
    expect('artist' in (calls[0].body as object)).toBe(false);
  });

  it('updateSong sends the known version (optimistic concurrency, 03 SY-1)', async () => {
    const song = songFixture('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
      version: 2,
    });
    const { api, calls } = recordingClient(
      new Response(JSON.stringify(song), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const remote = createRemoteRepository(api);

    await remote.updateSong('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
      version: 2,
      title: 'T',
      document: testDocument(),
    });

    expect(calls[0].method).toBe('PUT');
    expect(calls[0].url).toBe(
      'http://test.local/api/songs/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    );
    expect((calls[0].body as Record<string, unknown>).version).toBe(2);
  });

  it('sends the slug on create/update only when present (P2.9 FR-1.2.5)', async () => {
    // GIVEN a recording client (a fresh Response per call — a body
    // can only be read once):
    const song = songFixture('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const { api, calls } = recordingClient(
      () =>
        new Response(JSON.stringify(song), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    const remote = createRemoteRepository(api);

    // WHEN a slug edit rides a create and an update:
    await remote.createSong({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      title: 'T',
      document: testDocument(),
      slug: 'edited-slug',
    });
    await remote.updateSong('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
      version: 2,
      title: 'T',
      document: testDocument(),
      slug: 'edited-slug',
    });

    // THEN both bodies carry the slug field:
    expect((calls[0].body as Record<string, unknown>).slug).toBe('edited-slug');
    expect((calls[1].body as Record<string, unknown>).slug).toBe('edited-slug');

    // WHEN the same calls carry NO slug:
    await remote.createSong({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      title: 'T',
      document: testDocument(),
    });
    await remote.updateSong('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
      version: 2,
      title: 'T',
      document: testDocument(),
    });

    // THEN the field is omitted entirely — the server auto-derives
    // on create and keeps its current slug on update.
    expect('slug' in (calls[2].body as object)).toBe(false);
    expect('slug' in (calls[3].body as object)).toBe(false);
  });

  it('sends tags on create/update only when present (library-tags lane)', async () => {
    // GIVEN a recording client (a fresh Response per call):
    const song = songFixture('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const { api, calls } = recordingClient(
      () =>
        new Response(JSON.stringify(song), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    const remote = createRemoteRepository(api);

    // WHEN a tag list rides a create and an update:
    await remote.createSong({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      title: 'T',
      document: testDocument(),
      tags: ['rock', 'jazz'],
    });
    await remote.updateSong('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
      version: 2,
      title: 'T',
      document: testDocument(),
      tags: ['rock'],
    });

    // THEN both bodies carry the tags field verbatim:
    expect((calls[0].body as Record<string, unknown>).tags).toEqual([
      'rock',
      'jazz',
    ]);
    expect((calls[1].body as Record<string, unknown>).tags).toEqual(['rock']);

    // WHEN the same calls carry NO tags:
    await remote.createSong({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      title: 'T',
      document: testDocument(),
    });
    await remote.updateSong('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
      version: 2,
      title: 'T',
      document: testDocument(),
    });

    // THEN the field is omitted — the server keeps its own state.
    expect('tags' in (calls[2].body as object)).toBe(false);
    expect('tags' in (calls[3].body as object)).toBe(false);
  });

  it('getSong parses the tags field (always an array; defensive)', async () => {
    // GIVEN a server response WITH tags:
    const withTags = {
      ...songFixture('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
      tags: ['rock', 'jazz'],
    };
    const { api } = recordingClient(
      new Response(JSON.stringify(withTags), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const remote = createRemoteRepository(api);

    // WHEN fetched:
    const song = await remote.getSong('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

    // THEN the tags ride the record:
    expect(song.tags).toEqual(['rock', 'jazz']);

    // GIVEN a response WITHOUT the field (a legacy/foreign server):
    const withoutTags = {
      ...songFixture('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
    };
    delete (withoutTags as { tags?: unknown }).tags;
    const { api: api2 } = recordingClient(
      new Response(JSON.stringify(withoutTags), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const remote2 = createRemoteRepository(api2);

    // WHEN fetched:
    const untagged = await remote2.getSong(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    );

    // THEN it degrades to untagged (the SR-4 posture — never throws):
    expect(untagged.tags).toEqual([]);
  });

  it('sends comments/copyright on create/update only when present (comments/copyright lane)', async () => {
    // GIVEN a recording client (a fresh Response per call):
    const song = songFixture('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const { api, calls } = recordingClient(
      () =>
        new Response(JSON.stringify(song), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    const remote = createRemoteRepository(api);

    // WHEN header text rides a create and an update:
    await remote.createSong({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      title: 'T',
      document: testDocument(),
      comments: 'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
      copyright: 'CC0',
    });
    await remote.updateSong('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
      version: 2,
      title: 'T',
      document: testDocument(),
      comments: 'Capo 2',
    });

    // THEN both bodies carry the fields verbatim (the update's
    // copyright is OMITTED — absent keeps the server's value):
    expect((calls[0].body as Record<string, unknown>).comments).toBe(
      'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
    );
    expect((calls[0].body as Record<string, unknown>).copyright).toBe('CC0');
    expect((calls[1].body as Record<string, unknown>).comments).toBe('Capo 2');
    expect('copyright' in (calls[1].body as object)).toBe(false);

    // WHEN the same calls carry NO header text (a null comment —
    // the explicit clear — rides; undefined omits):
    await remote.createSong({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      title: 'T',
      document: testDocument(),
      comments: null,
    });
    await remote.updateSong('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
      version: 2,
      title: 'T',
      document: testDocument(),
    });

    // THEN the explicit null rides the create (the server's clear
    // posture) and the absent field is omitted on the update — the
    // server keeps its own state:
    expect((calls[2].body as Record<string, unknown>).comments).toBeNull();
    expect('comments' in (calls[3].body as object)).toBe(false);
    expect('copyright' in (calls[3].body as object)).toBe(false);
  });

  it('getSong parses the comments/copyright fields (always defined; defensive)', async () => {
    // GIVEN a server response WITH header text:
    const withHeader = {
      ...songFixture('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
      comments: 'Basic Banjo,Key of D, Drop C Tuning- Capo 2',
      copyright: 'CC0',
    };
    const { api } = recordingClient(
      new Response(JSON.stringify(withHeader), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const remote = createRemoteRepository(api);

    // WHEN fetched:
    const song = await remote.getSong('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

    // THEN the fields ride the record:
    expect(song.comments).toBe('Basic Banjo,Key of D, Drop C Tuning- Capo 2');
    expect(song.copyright).toBe('CC0');

    // GIVEN a response WITHOUT the fields (a legacy/foreign server):
    const withoutHeader = {
      ...songFixture('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
    };
    delete (withoutHeader as { comments?: unknown }).comments;
    delete (withoutHeader as { copyright?: unknown }).copyright;
    const { api: api2 } = recordingClient(
      new Response(JSON.stringify(withoutHeader), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const remote2 = createRemoteRepository(api2);

    // WHEN fetched:
    const headerless = await remote2.getSong(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    );

    // THEN it degrades to "no record value" (null — the SR-4
    // posture; never throws):
    expect(headerless.comments).toBeNull();
    expect(headerless.copyright).toBeNull();
  });

  it('propagates 409 stale_version from the server (the SY-2 input)', async () => {
    const { api } = recordingClient(
      new Response(
        JSON.stringify({
          error: { code: 'stale_version', message: 'server version is 3' },
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const remote = createRemoteRepository(api);

    const error = await remote
      .updateSong('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
        version: 1,
        title: 'T',
        document: testDocument(),
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).code).toBe('stale_version');
  });

  it('deleteSong targets the song path', async () => {
    const { api, calls } = recordingClient(
      new Response(JSON.stringify({ ok: true, id: 'x' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const remote = createRemoteRepository(api);

    await remote.deleteSong('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

    expect(calls[0].method).toBe('DELETE');
    expect(calls[0].url).toBe(
      'http://test.local/api/songs/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    );
  });
});
