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

import { Sink, UserRole } from './types';

export type UserGrantSink = Pick<
  Sink,
  | 'findUser'
  | 'addUserCanPush'
  | 'addUserCanAuthorise'
  | 'removeUserCanPush'
  | 'removeUserCanAuthorise'
>;

/**
 * Grant a repo role to an existing user. Returns false when the user does not
 * exist, or when the same account no longer holds the username once the grant
 * is written (it was deleted or renamed in between); the grant is then undone.
 *
 * Together with user delete and rename, which sweep the old name's grants
 * again after the account change is stored, this leaves no grant behind for a
 * deleted user or for the previous name of a renamed user.
 */
export const grantRepoRoleToUser = async (
  sink: UserGrantSink,
  repoId: string,
  username: string,
  role: UserRole,
): Promise<boolean> => {
  const name = username.toLowerCase();
  const user = await sink.findUser(name);
  if (!user) {
    return false;
  }

  if (role === 'canPush') {
    await sink.addUserCanPush(repoId, name);
  } else {
    await sink.addUserCanAuthorise(repoId, name);
  }

  const current = await sink.findUser(name);
  if (current && String(current._id) === String(user._id)) {
    return true;
  }

  if (role === 'canPush') {
    await sink.removeUserCanPush(repoId, name);
  } else {
    await sink.removeUserCanAuthorise(repoId, name);
  }
  return false;
};
