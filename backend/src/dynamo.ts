import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

let doc: DynamoDBDocumentClient | undefined;

export function getDoc(): DynamoDBDocumentClient {
  doc ??= DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });
  return doc;
}

/**
 * Reads a resource name from the environment. Locally, unset means "use the local fallback".
 * Inside Lambda, unset is a deployment mistake, so it throws instead of silently keeping
 * data somewhere it would vanish.
 */
export function fromEnv(envName: string): string | undefined {
  const value = process.env[envName];
  if (value) return value;
  if (process.env.AWS_LAMBDA_FUNCTION_NAME) throw new Error(`${envName} is not set on the Lambda function`);
  return undefined;
}
