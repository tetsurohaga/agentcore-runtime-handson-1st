#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { AgentCoreRuntimeStack } from '../lib/agentcore-stack';

const app = new cdk.App();

new AgentCoreRuntimeStack(app, 'AgentCoreRuntimeStack', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
});