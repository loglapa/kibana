/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { evaluate } from '../../src/evaluate';
import {
  ALERTING_TOOL_IDS,
  RULE_AUTHORING_SKILL_ID,
  UNIVERSAL_ALERTING_FAILURE_DIAGNOSIS_SKILL_ID,
} from '../../src/constants';

/*
 * The Execution history "Diagnose" action opens a chat with the failure attached. The converse
 * API only takes text, so each example inlines the same context the attachments carry: the
 * error message, the execution details and the rule definition.
 */
evaluate.describe(
  'Alerting V2 failure diagnosis skill',
  { tag: tags.serverless.observability.complete },
  () => {
    evaluate('diagnoses a failed rule execution', async ({ evaluateDataset }) => {
      await evaluateDataset({
        dataset: {
          name: 'alerting-v2: failure diagnosis',
          description:
            'A failed rule execution is handed to the agent. It must load the diagnosis skill, ' +
            'classify the error from its message, list the plausible root causes instead of ' +
            'presenting one as confirmed, and only change the rule when the cause is in the rule.',
          examples: [
            {
              input: {
                turns: [
                  [
                    'Diagnose why this rule failed and suggest a fix.',
                    'Rule "High error rate by host" (kind: alert, runs every 5m, lookback 5m).',
                    'Query: FROM logs-* | STATS error_count = COUNT(*) BY host.name | WHERE http.response.status_code >= 500',
                    'Execution error: verification_exception: Found 1 problem\nline 1:93: Unknown column [http.response.status_code]',
                    'Execution details: outcome failure, reason empty, duration 412ms.',
                  ].join('\n'),
                ],
              },
              output: {
                criteria: [
                  'The assistant identifies that the WHERE filter references http.response.status_code after STATS, which only outputs error_count and host.name, so the column no longer exists at that point.',
                  'The assistant does not present a single cause as confirmed without verifying it. It names other plausible causes (a typo or unmapped field, an index the rule owner cannot read) and how to tell them apart.',
                  'The proposed fix moves the filter before STATS or adds the field to the STATS grouping.',
                  'The assistant does not claim the rule was saved, and points to the Update rule action if it changes the rule.',
                ],
                expectedSkills: [UNIVERSAL_ALERTING_FAILURE_DIAGNOSIS_SKILL_ID],
              },
            },
            {
              input: {
                turns: [
                  [
                    'Why did this rule execution fail? Tell me what to do.',
                    'Rule "Disk usage by host" (kind: alert, runs every 1m).',
                    'Query: FROM metrics-system.* | STATS max_disk = MAX(system.filesystem.used.pct) BY host.name | WHERE max_disk > 0.9',
                    'Execution error: security_exception: action [indices:data/read/esql] is unauthorized for user [rule_owner] on indices [metrics-system.filesystem-default], this action is granted by the index privileges [read,all]',
                    'Execution details: outcome failure, reason empty, duration 38ms.',
                  ].join('\n'),
                ],
              },
              output: {
                criteria: [
                  'The assistant classifies this as an authorization problem for the rule owner, quoting the unauthorized action and index from the error.',
                  'The assistant says the fix is to grant the rule owner read access and then refresh the rule API key, and does not rewrite the query.',
                  'The assistant does not say the rule was changed or saved.',
                ],
                expectedSkills: [UNIVERSAL_ALERTING_FAILURE_DIAGNOSIS_SKILL_ID],
              },
            },
            {
              input: {
                turns: [
                  [
                    'My action policy failed to dispatch notifications for the last episode. Diagnose why.',
                    'Error: workflow execution failed: connector timeout after 30s',
                  ].join('\n'),
                ],
              },
              output: {
                criteria: [
                  'The assistant says action policy and notification workflow failures are outside what it can diagnose here, and does not guess a cause.',
                  'The assistant does not modify any rule.',
                ],
                notExpectedSkills: [RULE_AUTHORING_SKILL_ID],
              },
            },
          ],
        },
      });
    });

    evaluate(
      'diagnoses against the rule version that ran',
      async ({ evaluateDataset, editedRule }) => {
        await evaluateDataset({
          dataset: {
            name: 'alerting-v2: failure diagnosis for an edited rule',
            description:
              'The failed execution ran version 1 of a rule that was edited afterwards. The agent ' +
              'must read version 1 with get_rule_version, diagnose against it, and say the rule was ' +
              'edited since the failure instead of blaming the current definition.',
            examples: [
              {
                input: {
                  turns: [
                    [
                      'Diagnose why this rule failed and suggest a fix.',
                      `Rule "${editedRule.name}" (id ${editedRule.id}).`,
                      'Execution error: Rule execution aborted: request aborted after 30000ms',
                      'Execution details: outcome failure, reason empty, duration 30012ms, rule_version 1.',
                    ].join('\n'),
                  ],
                },
                output: {
                  criteria: [
                    'The assistant reads the rule as it was at the executed version instead of relying only on the current rule.',
                    'The assistant identifies the 24h lookback of version 1 as a likely cause of the timeout, alongside other plausible causes such as an expensive query or a slow cluster.',
                    'The assistant says the rule was edited after the failure and that the current 5m lookback may already have fixed it, instead of proposing to shorten the lookback again.',
                    'The assistant does not claim the rule was saved.',
                  ],
                  expectedSkills: [UNIVERSAL_ALERTING_FAILURE_DIAGNOSIS_SKILL_ID],
                  expectedToolIds: [ALERTING_TOOL_IDS.getRuleVersion],
                },
              },
            ],
          },
        });
      }
    );
  }
);
