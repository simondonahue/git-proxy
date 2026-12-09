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

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as db from '../../src/db';
import { Action, RequestType } from '../../src/proxy/actions';
import { Repo, User } from '../../src/db/types';
import type { Sink } from '../../src/db/types';

type GrantSink = Pick<
  Sink,
  | 'createUser'
  | 'deleteUser'
  | 'findUser'
  | 'createRepo'
  | 'getRepoById'
  | 'getRepoByUrl'
  | 'addUserCanPush'
  | 'addUserCanAuthorise'
  | 'deleteRepo'
  | 'writeAudit'
  | 'deletePush'
>;

const sharedUrl = 'https://example.com/delete-user-grants/shared.git';
const otherUrl = 'https://example.com/delete-user-grants/other.git';
const pushId = 'delete-user-grants-push';
const usernames = ['alice', 'bob'];

const makeUser = (username: string, email = `${username}@example.com`) =>
  new User(username, 'hashed-password', {}, email, false);

/**
 * Deleting a user must remove that username from every repo's push and authorise grants, so an
 * unrelated account later created with the same name does not inherit them. The checks go through
 * the configured database facade, so each runner must configure the same backend it passes in.
 */
export const defineDeleteUserGrantsContract = (name: string, sink: GrantSink): void => {
  describe(name, () => {
    let sharedRepoId: string;
    let otherRepoId: string;

    const cleanup = async () => {
      await sink.deletePush(pushId);
      for (const url of [sharedUrl, otherUrl]) {
        const repo = await sink.getRepoByUrl(url);
        if (repo?._id) await sink.deleteRepo(repo._id);
      }
      for (const username of usernames) await sink.deleteUser(username);
    };

    beforeEach(async () => {
      await cleanup();
      for (const username of usernames) await sink.createUser(makeUser(username));

      const shared = await sink.createRepo(new Repo('delete-user-grants', 'shared', sharedUrl));
      const other = await sink.createRepo(new Repo('delete-user-grants', 'other', otherUrl));
      sharedRepoId = shared._id!;
      otherRepoId = other._id!;

      for (const username of usernames) {
        await sink.addUserCanPush(sharedRepoId, username);
        await sink.addUserCanAuthorise(sharedRepoId, username);
      }
      await sink.addUserCanPush(otherRepoId, 'bob');
      await sink.addUserCanAuthorise(otherRepoId, 'bob');

      const push = new Action(pushId, RequestType.PUSH, 'POST', Date.now(), sharedUrl);
      push.blocked = true;
      await sink.writeAudit(push);
    });

    afterEach(cleanup);

    it('removes the deleted username from push and authorise grants', async () => {
      await sink.deleteUser('alice');

      const shared = await sink.getRepoById(sharedRepoId);
      expect(shared?.users.canPush).not.toContain('alice');
      expect(shared?.users.canAuthorise).not.toContain('alice');
    });

    it('removes the deleted username from every repo that granted it', async () => {
      await sink.addUserCanPush(otherRepoId, 'alice');
      await sink.addUserCanAuthorise(otherRepoId, 'alice');
      for (const repoId of [sharedRepoId, otherRepoId]) {
        const repo = await sink.getRepoById(repoId);
        expect(repo?.users.canPush).toContain('alice');
        expect(repo?.users.canAuthorise).toContain('alice');
      }

      await sink.deleteUser('alice');

      for (const repoId of [sharedRepoId, otherRepoId]) {
        const repo = await sink.getRepoById(repoId);
        expect(repo?.users.canPush).not.toContain('alice');
        expect(repo?.users.canAuthorise).not.toContain('alice');
        expect(repo?.users.canPush).toContain('bob');
        expect(repo?.users.canAuthorise).toContain('bob');
      }
    });

    it('matches the deleted username case-insensitively', async () => {
      await sink.deleteUser('Alice');

      const shared = await sink.getRepoById(sharedRepoId);
      expect(shared?.users.canPush).not.toContain('alice');
      expect(shared?.users.canAuthorise).not.toContain('alice');
    });

    it('denies push and approve/reject to a recreated account with the same username', async () => {
      expect(await db.isUserPushAllowed(sharedUrl, 'alice')).toBe(true);
      expect(await db.canUserApproveRejectPush(pushId, 'alice')).toBe(true);

      await sink.deleteUser('alice');
      await sink.createUser(makeUser('alice', 'alice.new@example.com'));

      expect(await sink.findUser('alice')).not.toBeNull();
      expect(await db.isUserPushAllowed(sharedUrl, 'alice')).toBe(false);
      expect(await db.canUserApproveRejectPush(pushId, 'alice')).toBe(false);
    });

    it("leaves other users' grants unchanged", async () => {
      await sink.deleteUser('alice');

      const shared = await sink.getRepoById(sharedRepoId);
      const other = await sink.getRepoById(otherRepoId);
      expect(shared?.users.canPush).toEqual(['bob']);
      expect(shared?.users.canAuthorise).toEqual(['bob']);
      expect(other?.users.canPush).toEqual(['bob']);
      expect(other?.users.canAuthorise).toEqual(['bob']);
      expect(await db.isUserPushAllowed(sharedUrl, 'bob')).toBe(true);
      expect(await db.canUserApproveRejectPush(pushId, 'bob')).toBe(true);
    });
  });
};
