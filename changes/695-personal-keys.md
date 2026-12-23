---
section: security
---

- **Reading your SSH keys or AWS credentials asks at every permission level.** Under Full and Unrestricted an agent could `cat ~/.ssh/id_ed25519` or copy `~/.aws` without a word. Any file in `~/.ssh` but `config`, `config.d`, `known_hosts`, `authorized_keys` and public keys, and everything in `~/.aws`, now asks first, also through the whole folder, a wildcard or a container mount. Using a key (`ssh -i`, `git push`, `ssh-add`, `aws`) and listing the folders still run.
