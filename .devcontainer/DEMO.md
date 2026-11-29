# Shree Deshik HRMS – live demo (Codespace)

Open the **PORTS** tab → port **3000** → the globe icon. (It opens by itself the first time.)

All logins use the password **Demo#Pass2026** – demo data only, nothing here is real.

| Login | Role |
|---|---|
| `owner` | Super Admin – everything, salary rules, themes |
| `hr` | HR manager |
| `accounts` | Accountant |
| `vikram` | Site manager (team approvals, live GPS of own team) |
| `rahul`, `suresh`, `kiran`, `priya`, `neha` | Employees |

- Everything is the real system – one database, one salary engine, one approval system. Changes you make are saved in this Codespace only.
- The Codespace stops after 30 minutes without use; start it again from GitHub → Code → Codespaces. Data stays until you delete the Codespace.
- Map tiles need internet (they load normally here).
- Logs: `.demo-logs/api.log`, `.demo-logs/web.log`. Restart: `bash .devcontainer/start.sh`.
