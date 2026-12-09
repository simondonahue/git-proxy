/**
 * Copyright 2026 GitProxy Contributors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { describe, it, expect, vi } from 'vitest';
import { removeOrphanedRepoGrants } from '../../../src/db/migrations/removeOrphanedRepoGrants';
import { migrations } from '../../../src/db/migrations/registry';
import type { Sink } from '../../../src/db/types';

type Grants = { canPush: string[]; canAuthorise: string[] };

const makeSink = (usernames: string[], repos: Record<string, Grants>) => {
  const store = new Map(
    Object.entries(repos).map(([id, users]) => [
      id,
      { canPush: [...users.canPush], canAuthorise: [...users.canAuthorise] },
    ]),
  );
  const updateRepo = vi.fn(async (repo: { _id: string; users: Grants }) => {
    store.set(repo._id, structuredClone(repo.users));
  });
  const sink = {
    getUsers: async () => usernames.map((username) => ({ username })),
    getRepos: async () =>
      [...store.entries()].map(([_id, users]) => ({ _id, users: structuredClone(users) })),
    updateRepo,
  } as unknown as Sink;
  return { sink, store, updateRepo };
};

describe('removeOrphanedRepoGrants migration', () => {
  it('is registered under a sortable, timestamped id after the existing migrations', () => {
    expect(removeOrphanedRepoGrants.id).toBe('20261209-remove-orphaned-repo-grants');
    expect(migrations[migrations.length - 1]).toBe(removeOrphanedRepoGrants);
  });

  it('removes grants whose username has no user record and keeps the rest', async () => {
    const { sink, store, updateRepo } = makeSink(['alice', 'bob'], {
      r1: { canPush: ['alice', 'ghost'], canAuthorise: ['ghost', 'bob'] },
      r2: { canPush: [], canAuthorise: ['phantom'] },
      r3: { canPush: ['bob'], canAuthorise: [] },
    });

    await removeOrphanedRepoGrants.up(sink);

    expect(store.get('r1')).toEqual({ canPush: ['alice'], canAuthorise: ['bob'] });
    expect(store.get('r2')).toEqual({ canPush: [], canAuthorise: [] });
    expect(store.get('r3')).toEqual({ canPush: ['bob'], canAuthorise: [] });
    expect(updateRepo.mock.calls.map(([repo]) => repo._id)).toEqual(['r1', 'r2']);
    expect(updateRepo.mock.calls[0][0]).toEqual(
      expect.objectContaining({ lastModified: expect.any(String) }),
    );
  });

  it('matches grants to users case-insensitively, removing mixed-case orphans', async () => {
    const { sink, store } = makeSink(['alice'], {
      r1: { canPush: ['Alice', 'Ghost'], canAuthorise: ['alice', 'GHOST'] },
    });

    await removeOrphanedRepoGrants.up(sink);

    expect(store.get('r1')).toEqual({ canPush: ['Alice'], canAuthorise: ['alice'] });
  });

  it('changes nothing when re-run', async () => {
    const { sink, updateRepo } = makeSink(['alice'], {
      r1: { canPush: ['alice', 'ghost'], canAuthorise: ['ghost'] },
    });

    await removeOrphanedRepoGrants.up(sink);
    updateRepo.mockClear();
    await removeOrphanedRepoGrants.up(sink);

    expect(updateRepo).not.toHaveBeenCalled();
  });

  it('has no down(), because removed grants cannot be restored', () => {
    expect(removeOrphanedRepoGrants.down).toBeUndefined();
  });
});
