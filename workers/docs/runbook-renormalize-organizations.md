# Runbook：簡繁轉換改為靜態字表後，重算 organization 正規化欄位

## 為什麼需要

`normalizeToTraditional` 從「D1 + Gemini 學習的對照表」改成「靜態 OpenCC 字表」。資料庫裡已存的比對鍵是用舊表算的，新舊結果不同的字會造成搜尋漏掉。

受影響的欄位（兩個都要處理，因為 `org-tools.ts` 會用 `organization_normalized = name_normalized` 做跨表比對）：

| 欄位 | 來源 | 算法 |
|---|---|---|
| `received_cards.organization_normalized` | `organization` | `normalizeToTraditional` |
| `organizations.name_normalized` | `name` | 純 ASCII 轉小寫，否則 `normalizeToTraditional` |

**既有的 `backfill-organization-normalized` cron 幫不上忙：** 它只處理 `organization_normalized IS NULL` 的列，而且不處理 `organizations`。所以改用離線腳本 `scripts/renormalize-organizations.ts`。

## 腳本做什麼

- 完全離線、唯讀：只讀你匯出的 JSON，不連資料庫。
- 只產出「值真的會變」的列，並附上對應的還原語句。
- `organizations` 有 `UNIQUE(user_email, name_normalized)`，新值會撞到其他列的就跳過，列在 `report.md` 讓人工處理。
- 產出含業務資料，**不要放進 git**，放在 `/tmp` 之類的位置。

## 步驟

以下 `<ENV>` 請換成目標環境的 wrangler 設定（repo 內的 `wrangler.toml` 只有 staging；production 請用你實際的設定）。先在 staging 完整走一遍。

### 0. 前置

- 簡繁轉換的修正已合併（含 KEEP 名單），部署用的就是這個版本。
- 在要處理的環境記下 D1 Time Travel 書籤，作為整庫還原點：
  `npx wrangler d1 time-travel info DB --env <ENV>`

### 1. 匯出（唯讀）

```bash
W=/tmp/renorm-<ENV>; mkdir -p $W
npx wrangler d1 execute DB --remote --env <ENV> --json \
  --command "SELECT uuid, organization, organization_normalized FROM received_cards" > $W/cards.json
npx wrangler d1 execute DB --remote --env <ENV> --json \
  --command "SELECT uuid, user_email, name, name_normalized FROM organizations" > $W/orgs.json
```

### 2. 乾跑並檢視報告（部署之前做）

```bash
npx tsx scripts/renormalize-organizations.ts $W/cards.json $W/orgs.json $W/out
less $W/out/report.md
```

檢查：

- 變更筆數是否合理（只應是含簡體字的列）。
- 抽樣是否符合預期，例如 `万国工厂 -> 萬國工廠`。
- 有沒有「看起來不該變」的列。如果有，先停下來查原因，不要往下做。
- `UNIQUE collisions` 區塊：這些列腳本不會動，要人工決定（合併組織或改名）。

### 3. 部署新版 Worker

```bash
npm run deploy:staging        # production：npm run deploy:production
```

部署後到步驟 4 之間，含「變更字」的組織搜尋會暫時漏掉，**步驟 3 和 4 請連續做。**

### 4. 套用

```bash
npx wrangler d1 execute DB --remote --env <ENV> --file $W/out/apply.sql
```

`rollback.sql` 留著，必要時用同樣方式套用即可還原這批列。

### 5. 驗證

- 重新匯出一次（步驟 1），再跑腳本：**預期 0 筆變更**（只剩步驟 2 列出的撞鍵項目）。
- 在 UI／MCP 搜尋一個含簡體字的組織名（例如 `广达`），確認能找到繁體的卡片。

### 6. 還原（如果需要）

- 局部：套用 `rollback.sql`。
- 整庫：用步驟 0 的 Time Travel 書籤還原，這會一併丟掉書籤之後的所有寫入，慎用。

## 已知注意事項

- `scheduled()` **沒有**呼叫 `backfillOrganizationNormalized`，只有手動的 `/api/admin/trigger-cron` 會跑，而且那個端點會一併觸發所有 AI 任務，不建議用在這裡。`mcp/tools.ts` 註解寫的「backfill cron 會補」實際上不成立，MCP 編輯後被設成 NULL 的 `organization_normalized` 不會自動補回，這是既有問題，與本次無關。
- KEEP 名單（`scripts/gen-st-characters.py`）的字刻意不轉換。改這份名單等於改比對鍵，改完要重新跑本流程。
- 這條流程之後，才能安全移除學習用的 Durable Object、retry cron 與 D1 資料表。
