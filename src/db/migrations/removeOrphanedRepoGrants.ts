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

import type { Migration } from './index';

/**
 * Repo grants are stored as bare usernames, and deleting a user used to leave
 * them behind, so an account later created with the same name inherited push
 * and approval rights. This removes every canPush/canAuthorise entry whose
 * username matches no existing user, comparing case-insensitively so legacy
 * mixed-case entries are caught too. Grants of existing users are untouched
 * and a re-run finds nothing to remove. Removed grants cannot be restored, so
 * there is no down().
 */
export const removeOrphanedRepoGrants: Migration = {
  id: '20261209-remove-orphaned-repo-grants',

  up: async (sink) => {
    const users = await sink.getUsers();
    const known = new Set(users.map((user) => user.username.toLowerCase()));
    const isKnown = (username: string) => known.has(username.toLowerCase());
    const repos = await sink.getRepos();
    for (const repo of repos) {
      const canPush = repo.users?.canPush ?? [];
      const canAuthorise = repo.users?.canAuthorise ?? [];
      if (!repo._id || (canPush.every(isKnown) && canAuthorise.every(isKnown))) {
        continue;
      }
      await sink.updateRepo({
        _id: repo._id,
        users: { canPush: canPush.filter(isKnown), canAuthorise: canAuthorise.filter(isKnown) },
        lastModified: new Date().toISOString(),
      });
    }
  },
};
