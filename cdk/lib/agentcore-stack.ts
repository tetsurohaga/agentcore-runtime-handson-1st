import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as agentcore from 'aws-cdk-lib/aws-bedrockagentcore';
import * as path from 'path';
import { ContainerImageBuild } from '@cdklabs/deploy-time-build';
import { Platform } from 'aws-cdk-lib/aws-ecr-assets';

export class AgentCoreRuntimeStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // fromAsset()はDockerfileのあるディレクトリを指定する
    // CDKがDockerイメージをビルドしてECRにプッシュするまでを自動化する
    const agentcoreRuntimeImage = new ContainerImageBuild(this, 'SearchAgentImage', {
      directory: path.join(__dirname, '../../backend'),
      // AgentCore RuntimeのmicroVMはARM64のため必須
      // x86_64を指定するとデプロイは成功するが実行時にエラーになる
      platform: Platform.LINUX_ARM64,
    });

    // AgentCore Runtimeの作成
    const runtime = new agentcore.Runtime(this, 'SearchAgentRuntime', {
      runtimeName: 'search_agent_runtime',
      agentRuntimeArtifact: agentcore.AgentRuntimeArtifact.fromEcrRepository(
        agentcoreRuntimeImage.repository,
        agentcoreRuntimeImage.imageTag
      ),
      description: 'AgentCore Runtime with Tavily search',
    });

    // Tavily API Key は実行時に Secrets Manager（bdcore/tavily-key）から取得する
    // シークレットの ARN 末尾には自動でランダムな6文字が付くため -?????? で一致させる
    runtime.addToRolePolicy(
      new cdk.aws_iam.PolicyStatement({
        effect: cdk.aws_iam.Effect.ALLOW,
        actions: ['secretsmanager:GetSecretValue'],
        resources: [
          `arn:aws:secretsmanager:ap-northeast-1:${this.account}:secret:bdcore/tavily-key-??????`,
        ],
      })
    );

    // 汎用的に使用できるようリソースARNにワイルドカードリージョン（*）を使用
    runtime.addToRolePolicy(
      new cdk.aws_iam.PolicyStatement({
        effect: cdk.aws_iam.Effect.ALLOW,
        actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
        resources: [
          `arn:aws:bedrock:*::foundation-model/*`,
          `arn:aws:bedrock:*:${this.account}:inference-profile/*`,
        ],
      })
    );

    // Outputs
    new cdk.CfnOutput(this, 'RuntimeId', {
      value: runtime.agentRuntimeId,
      description: 'AgentCore Runtime ID',
    });

    new cdk.CfnOutput(this, 'RuntimeArn', {
      value: runtime.agentRuntimeArn,
      description: 'AgentCore Runtime ARN',
    });
  }
}