# agentcore-handson
---
Web 検索ができる AI エージェントを、Amazon Bedrock AgentCore Runtime に CDK でデプロイするハンズオンのプロジェクト。

- 元にした記事: [AgentCore × CDK ハンズオン #1 AgentCore Runtime](https://builder.aws.com/content/39I15DNA7K0knBHBF7UuWRXGaZT/agentcore-cdk-1-agentcore-runtime)
- 記事のコードのままでは動かない箇所があったため、手を入れている（[記事からの変更点](#記事からの変更点)）。

## 全体像

---
```
ユーザー ──(HTTP)──▶ AgentCore Runtime（コンテナ: backend/）
                         │
                         ├─▶ Amazon Bedrock（Claude Sonnet 5.5）   … 回答の生成
                         ├─▶ Tavily MCP サーバー（mcp.tavily.com） … Web 検索
                         └─▶ Secrets Manager（bdcore/tavily-key）   … Tavily の APIキー取得
```

- **エージェント**: Python + [Strands Agents](https://strandsagents.com/)。`backend/` にある。
- **インフラ**: AWS CDK（TypeScript）。`cdk/` にある。`cdk deploy` で、コンテナイメージのビルドと ECR への push、Runtime の作成までまとめて行う。
- **リージョン**: `ap-northeast-1`（東京）

## ディレクトリ構成

---
```
agentcore-handson/
├── README.md                  … このファイル
├── backend/                   … エージェント本体（Runtime にデプロイされるコンテナの中身）
│   ├── src/
│   │   └── agent.py           … ★エージェントのコード（モデル・ツール・プロンプト・エントリーポイント）
│   ├── pyproject.toml         … Python の依存パッケージ
│   ├── uv.lock                … ローカル実行用のバージョン固定（※コンテナビルドでは使われない）
│   ├── Dockerfile             … Runtime 用のコンテナ定義
│   ├── .dockerignore
│   └── .python-version        … ローカルの Python バージョン（3.13）
└── cdk/                       … インフラ定義（CDK / TypeScript）
    ├── bin/
    │   └── app.ts             … ★CDK アプリの入口。AgentCoreRuntimeStack を作る
    ├── lib/
    │   └── agentcore-stack.ts … ★スタック定義（イメージビルド・Runtime・IAM 権限）
    ├── cdk.json               … CDK の設定。"app" が bin/app.ts を指している
    ├── package.json           … CDK の依存パッケージ（CDK CLI もここで固定）
    └── tsconfig.json          … TypeScript の設定
```

★ が普段触るファイル。

- `backend/src/agent.py`
- `cdk/lib/agentcore-stack.ts`
- `cdk/bin/app.ts`

## 主要ファイル

---
### `backend/src/agent.py`

エージェントの処理はこのファイル1つにまとまっている。上から順に次のとおり。

| 部分 | 内容 |
|---|---|
| `get_tavily_api_key()` | Secrets Manager の `bdcore/tavily-key` から Tavily の APIキーを取得する。値は文字列でも、値が1つだけの JSON（コンソールの「キー/値」形式）でもよい |
| `model = BedrockModel(...)` | 使うモデルの指定（[モデルの定義箇所](#モデルの定義箇所) を参照） |
| `tavily_mcp = MCPClient(...)` | Tavily 公式のリモート MCP サーバーに接続する。検索ツールは Tavily 側から提供される（`tavily_search` / `tavily_extract` / `tavily_crawl` / `tavily_map` / `tavily_research`） |
| `agent = Agent(...)` | エージェントの組み立て。`system_prompt` で振る舞い（日本語で答える等）を指定している |
| `invoke()` | Runtime から呼ばれる入口。`{"prompt": "..."}` を受け取り、回答のテキストをストリーミングで返す |

### `cdk/lib/agentcore-stack.ts`

| 部分 | 内容 |
|---|---|
| `ContainerImageBuild` | `backend/` をコンテナイメージにビルドして ECR に push する。ビルドは手元ではなく AWS の CodeBuild 上で行われるので、ローカルに Docker は不要。ARM64 指定は必須（Runtime が ARM64 のため。x86_64 だとデプロイは通るが実行時に失敗する） |
| `new agentcore.Runtime(...)` | AgentCore Runtime 本体。`aws-cdk-lib/aws-bedrockagentcore` を使用 |
| `addToRolePolicy`（Secrets Manager） | Runtime のロールに `bdcore/tavily-key` の読み取りだけを許可する |
| `addToRolePolicy`（Bedrock） | Runtime のロールに Bedrock のモデル呼び出しを許可する |
| `CfnOutput` | デプロイ後に Runtime の ID と ARN を出力する |

## AWS コンソールで見るときの情報

リージョンは **東京（ap-northeast-1）**。

| サービス | 名前・見つけ方 | 用途 |
|---|---|---|
| CloudFormation | スタック `AgentCoreRuntimeStack` | 作ったリソースの一覧（「リソース」タブ）と Runtime の ID / ARN（「出力」タブ） |
| Amazon Bedrock AgentCore | Runtime `search_agent_runtime` | エージェントの実行環境 |
| ECR | `agentcoreruntimestack-searchagentimagerepository…` で始まるリポジトリ | エージェントのコンテナイメージ |
| IAM | `AgentCoreRuntimeStack-SearchAgentRuntimeExecution…` で始まるロール | Runtime の実行ロール（Bedrock・Secrets Manager への権限） |
| Secrets Manager | `bdcore/tavily-key` | Tavily の APIキー。**CDK の管理外（手動で作成したもの）** |
| CodeBuild | `AgentCoreRuntimeStack` 関連のプロジェクト | デプロイ時のコンテナイメージのビルド。ビルドで失敗したときにログを見る |
| CloudWatch Logs | `/aws/bedrock-agentcore/runtimes/` で始まるロググループ | Runtime 実行時のログ。エラー調査用 |

ECR・IAM・CodeBuild の名前の末尾には、CDK が自動で付けたランダムな文字列が付く。正確な名前は CloudFormation の「リソース」タブから辿るのが確実。

## モデルの定義箇所

---
モデルは数か月単位で入れ替わり、古いモデルは使えなくなる。**動かなくなったら最初にここを疑う。**

- **定義箇所**: `backend/src/agent.py` の `BedrockModel(model_id=...)`
- **現在の値**: `global.anthropic.claude-sonnet-5-5`（Claude Sonnet 5.5）

**ID の頭に付くプレフィックスの意味**

| プレフィックス | 意味 |
|---|---|
| `global.` | 世界中のリージョンに振り分けて処理する。新しいモデルはまずこれで出ることが多い。日本国外で処理されることがある |
| `jp.` | 日本国内（東京・大阪）だけで処理する。データを国内に留めたいときに使う |

**モデルを変えるときの手順**

1. 東京リージョンで使えるモデル ID を確認する。
   ```bash
   aws bedrock list-inference-profiles --region ap-northeast-1 \
     --query "inferenceProfileSummaries[?contains(inferenceProfileId, 'anthropic')].inferenceProfileId"
   ```
2. `agent.py` の `model_id` を書き換え、ローカルで動作確認してからデプロイする。
3. IAM 権限は全リージョン・全モデルを許可しているので、モデルを変えても CDK の変更は不要。

**よく出るエラー**
- `This Model is marked by provider as Legacy ...`: モデルが古くなった（Legacy）。新しいモデルに切り替える。
- 新しいモデルに変えた直後の `AccessDeniedException`: アカウント側でアクセスが有効になるまで数分かかることがある。少し待って再試行する。

## 設定を変更するときの注意点

---
- **リージョンが複数箇所に直接書かれている。** リージョンを変えるなら、次の全部を揃える。
  - `agent.py`: モデルとシークレットの `region_name`
  - `Dockerfile`: `AWS_REGION`
  - `agentcore-stack.ts`: Secrets Manager の ARN
- **シークレット名 `bdcore/tavily-key` は2箇所に書かれている。** `agent.py` の `SecretId` と `agentcore-stack.ts` のポリシーの ARN。片方だけ変えると、デプロイ後の実行時に権限エラーになる。
- **`runtimeName`（`search_agent_runtime`）を変えると Runtime が作り直される。** エンドポイント（ARN）も変わるので、呼び出し側の設定も直す必要がある。
- **コンテナのパッケージのバージョンは固定されていない。** `Dockerfile` は `pyproject.toml` から直接インストールしていて、`uv.lock` を使っていない。そのため、デプロイのたびにその時点の最新版が入る。ローカルでは動くのにデプロイ後だけ壊れる場合は、パッケージの更新を疑う（Tavily ツールが削除されたのもこれが原因）。
- **Python のバージョンがローカルとコンテナで違う。** ローカルは 3.13、コンテナは 3.12（`Dockerfile` のベースイメージ）。
- **`strands-agents-tools` は依存から外している。** Tavily を MCP に移して不要になったため。Strands の他の組み込みツールを使いたくなったら、`pyproject.toml` に戻す。
- **デプロイ前に `npx cdk diff` で差分を確認する。** 特に `AWS::BedrockAgentCore::Runtime` に `replace` が付いていないかを見る。

## ローカルでの起動と動作確認

---
### 事前準備

- [uv](https://docs.astral.sh/uv/) がインストールされていること。
- 手元の AWS 認証情報で、次の2つができること。
  - Bedrock でのモデルの呼び出し
  - Secrets Manager の `bdcore/tavily-key` の読み取り

  ローカル実行時も、APIキーは Secrets Manager から取得する（環境変数では渡さない）。

### 起動

```bash
cd backend
uv sync              # 初回、または依存を変えたとき
uv run src/agent.py  # http://localhost:8080 で起動する
```

`VIRTUAL_ENV ... does not match` という警告が出ることがある。pyenv の環境が有効になっているだけで、uv はプロジェクトの `.venv` を使っているので無視してよい。

### 動作確認（別のターミナルで）

```bash
# 生存確認
curl http://localhost:8080/ping

# エージェントに質問する（回答がストリーミングで返る）
curl -X POST http://localhost:8080/invocations \
  -H "Content-Type: application/json" \
  -d '{"prompt": "2025年のノーベル物理学賞について教えてください"}'
```

Web 検索が必要な質問をすると、Tavily の検索まで含めて確認できる。

## デプロイ（CDK）

---
コマンドはすべて `cdk/` ディレクトリで実行する。

```bash
cd cdk
npm install          # 初回のみ

npx cdk synth        # CloudFormation テンプレートを生成する（構文・設定の確認）
npx cdk diff         # デプロイ済みの環境との差分を確認する
npx cdk deploy       # デプロイする
```

- **`cdk` ではなく `npx cdk` を使う。** `npx cdk` はプロジェクトの `package.json` で固定した CLI を使う。グローバルの `cdk` とはバージョンが違うことがある。
- **CLI が古いというエラーが出たら、プロジェクト側の CLI を上げる。** `Cloud assembly schema version mismatch` は、CDK のライブラリに対して CLI が古いときに出る。次のコマンドで上げる。
  ```bash
  npm install -D aws-cdk@latest
  ```
- **synth で出る次の2つのメッセージは無視してよい。**
  - `INFO Container URI validation skipped ...`
  - `feature flags are not configured`
- **後片付け**: `npx cdk destroy` でスタックごと削除する。Secrets Manager のシークレットは CDK の管理外なので、不要なら別途削除する。

## 運用上の注意

---
### Tavily の APIキー（シークレット）

- **キーの保存場所**: Secrets Manager の `bdcore/tavily-key`（東京リージョン）だけ。コードやデプロイ設定には含めない。
- **キーの入れ替え**: シークレットの値を更新するだけでよく、**再デプロイは不要**。ただし、キーはエージェントの起動時に一度だけ読む。起動済みのセッションは古いキーを使い続け、セッションが入れ替わると新しいキーが使われる。
- **値の形式**: そのままの文字列（`tvly-...`）か、値が1つだけの JSON（`{"api_key": "tvly-..."}` など）。
- **キーをログやチャットに貼らない。** 以前は環境変数でキーを渡していたため、過去の CloudFormation テンプレートにはキーが平文で残っている。その時期のキーは無効化済みの前提。

### その他

- **料金**: 次の3つに料金がかかる。使わない期間が長いなら `npx cdk destroy` で消しておくとよい。
  - Bedrock のモデル呼び出し（従量課金）
  - Tavily の検索（無料枠を超えた分）
  - ECR のイメージ保存
- **ログ**: 実行時のエラーは CloudWatch Logs（`/aws/bedrock-agentcore/runtimes/...`）で確認する。

## 記事からの変更点

---
元記事のコードから、動かすために次の変更をしている。記事と見比べるときの参考に。

| 項目 | 記事 | このプロジェクト | 理由 |
|---|---|---|---|
| Web 検索ツール | `strands_tools.tavily` の `tavily_search` | Tavily 公式のリモート MCP サーバー（`MCPClient`） | `strands-agents-tools` v0.9.0 で tavily ツールが削除されたため |
| モデル | `jp.anthropic.claude-sonnet-4-5-20250929-v1:0` | `global.anthropic.claude-sonnet-5-5` | Sonnet 4.5 が Legacy になり使えなくなったため |
| APIキーの渡し方 | 環境変数 `TAVILY_API_KEY`（デプロイ時に設定） | Secrets Manager `bdcore/tavily-key` | 記事の「本番環境での推奨」を採用 |
| AgentCore の CDK ライブラリ | `@aws-cdk/aws-bedrock-agentcore-alpha` | `aws-cdk-lib/aws-bedrockagentcore` | alpha 版が非推奨になり、正式版が `aws-cdk-lib` に入ったため |
| `cdk.json` の `"app"` | `bin/cdk.ts`（cdk init の初期値のまま） | `bin/app.ts` | 初期値のままだと空のスタックがデプロイされるため |
| init の雛形ファイル | `cdk/bin/cdk.ts`・`cdk/lib/cdk-stack.ts`・`cdk/test/`・`cdk/jest.config.js`・`backend/src/agentcore_handson_backend/` | 削除（jest 関連のパッケージと `npm test` も削除） | 使っていないため |
