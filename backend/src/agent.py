from bedrock_agentcore import BedrockAgentCoreApp
from strands import Agent
from strands.models import BedrockModel
from strands.tools.mcp import MCPClient
import boto3
import json

app = BedrockAgentCoreApp()


def get_tavily_api_key() -> str:
    """Secrets Manager から Tavily の APIキーを取得する"""
    client = boto3.client('secretsmanager', region_name='ap-northeast-1')
    response = client.get_secret_value(SecretId='bdcore/tavily-key')
    secret = response['SecretString']
    # コンソールで「キー/値」形式で作った場合は {"キー名": "tvly-..."} の JSON になるので、その値を取り出す
    try:
        parsed = json.loads(secret)
    except json.JSONDecodeError:
        return secret
    if isinstance(parsed, dict) and len(parsed) == 1:
        return next(iter(parsed.values()))
    raise ValueError("シークレット bdcore/tavily-key は文字列か、値が1つだけの JSON にしてください")

# Bedrockモデルの設定
model = BedrockModel(
    model_id="global.anthropic.claude-sonnet-5-5",
    region_name="ap-northeast-1"
)

# Tavily 公式リモート MCP サーバー（APIキーはURLのクエリで渡す）
tavily_mcp = MCPClient(
    url=f"https://mcp.tavily.com/mcp/?tavilyApiKey={get_tavily_api_key()}",
    # 検索ツールだけ使いたい場合（任意）:
    # tool_filters={"allowed": ["tavily_search"]},
)

# エージェントの作成
agent = Agent(
    name="SearchAssistant",
    model=model,
    tools=[tavily_mcp],  # MCPClient をそのまま渡すと、接続と終了は Strands が管理する
    system_prompt="""あなたは親切なAIアシスタントです。
ユーザーの質問に対して、必要に応じてWeb検索を使用して正確な情報を提供してください。
日本語で応答してください。""",
)

@app.entrypoint
async def invoke(payload, context):
    """AgentCore Runtime エントリーポイント"""
    
    # ペイロードからパラメータを取得
    user_message = payload.get("prompt", "")
    
    # ストリーミングレスポンス
    stream = agent.stream_async(user_message)
    async for event in stream:
        if event.get('event', {}).get('contentBlockDelta', {}).get('delta', {}).get('text'):
            yield event['event']['contentBlockDelta']['delta']['text']

if __name__ == "__main__":
    app.run()