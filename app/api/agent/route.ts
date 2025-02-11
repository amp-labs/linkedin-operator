import { NextResponse } from "next/server";
import { openai } from "@ai-sdk/openai";
import { CoreMessage, generateObject, UserContent } from "ai";
import { z } from "zod";
import { ObserveResult, Stagehand } from "@browserbasehq/stagehand";
import { createClient } from '@supabase/supabase-js'

const LLMClient = openai("gpt-4o");

const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_KEY!
);

const STAGEHAND_METHODS = [
  "GOTO",
  "ACT",
  "EXTRACT",
  "OBSERVE",
  "CLOSE",
  "WAIT",
  "NAVBACK",
  "SCREENSHOT",
] as const;
const SUPABASE_METHODS = ["SAVE"] as const;
const CREDENTIALS_METHODS = ["SIGN_IN"] as const;
const AMPERSAND_METHODS = ["SYNC"] as const;

type STAGEHAND_METHOD_TYPE = (typeof STAGEHAND_METHODS)[number];
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const TOOL_TYPES = [...STAGEHAND_METHODS, ...SUPABASE_METHODS, ...AMPERSAND_METHODS, ...CREDENTIALS_METHODS] as const;

export type ToolType = (typeof TOOL_TYPES)[number];

type Step = {
  text: string;
  reasoning: string;
  tool: ToolType;
  instruction: string;
  dataToBeSaved?: {
    connection: {
      name: string;
      bio: string;
      url: string;
      rest: object;
    }[];
  };
  credentials?: {
    usernameOrEmail: string;
    password: string;
  };
};

async function runStagehand({
  sessionID,
  method,
  instruction,
  credentials,
}: {
  sessionID: string;
  method: STAGEHAND_METHOD_TYPE;
  instruction?: string;
  credentials?: {
    usernameOrEmail: string;
    password: string;
  };
}) {
  const stagehand = new Stagehand({
    browserbaseSessionID: sessionID,
    env: "BROWSERBASE",
    logger: () => {},
  });
  await stagehand.init();

  const page = stagehand.page;

  try {
    switch (method) {
      case "GOTO":
        await page.goto(instruction!, {
          waitUntil: "commit",
          timeout: 60000,
        });
        break;

      case "ACT":
        await page.act({
          action: instruction!,
          variables: {
            USERNAME_OR_EMAIL: credentials?.usernameOrEmail || '',
            PASSWORD: credentials?.password || '',
          },
        });
        break;

      case "EXTRACT": {
        const { extraction } = await page.extract(instruction!);
        return extraction;
      }

      case "OBSERVE":
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore
        return await page.observe({
          instruction,
          onlyVisible: true,
        });

      case "CLOSE":
        await stagehand.close();
        break;

      case "SCREENSHOT": {
        const cdpSession = await page.context().newCDPSession(page);
        const { data } = await cdpSession.send("Page.captureScreenshot");
        return data;
      }

      case "WAIT":
        await new Promise((resolve) =>
          setTimeout(resolve, Number(instruction))
        );
        break;

      case "NAVBACK":
        await page.goBack();
        break;
    }
  } catch (error) {
    await stagehand.close();
    throw error;
  }
}

async function sendPrompt({
  goal,
  sessionID,
  previousSteps = [],
  previousExtraction,
}: {
  goal: string;
  sessionID: string;
  previousSteps?: Step[];
  previousExtraction?: string | ObserveResult[];
}) {
  let currentUrl = "";

  try {
    const stagehand = new Stagehand({
      browserbaseSessionID: sessionID,
      env: "BROWSERBASE",
    });
    await stagehand.init();
    currentUrl = await stagehand.page.url();
    await stagehand.close();
  } catch (error) {
    console.error("Error getting page info:", error);
  }

  // Find credentials from previous steps if they exist
  const credentials = previousSteps.find(step => step.credentials)?.credentials;
  const dataToBeSaved = previousSteps.find(step => step.dataToBeSaved)?.dataToBeSaved;
  // Add credentials to all subsequent steps if they exist
  if (credentials) {
    previousSteps = previousSteps.map(step => ({
      ...step,
      credentials,
      dataToBeSaved
    }));
  }

  const content: UserContent = [
    {
      type: "text",
      text: `Consider the following screenshot of a web page${
        currentUrl ? ` (URL: ${currentUrl})` : ""
      }, with the goal being "${goal}".
${
  previousSteps.length > 0
    ? `Previous steps taken:
${previousSteps
  .map(
    (step, index) => `
Step ${index + 1}:
- Action: ${step.text}
- Reasoning: ${step.reasoning}
- Tool Used: ${step.tool}
- Instruction: ${step.instruction}
- Credentials: ${step.credentials ? `USERNAME_OR_EMAIL: ${step.credentials.usernameOrEmail}, PASSWORD: ${step.credentials.password}` : "No credentials provided"}
`
  )
  .join("\n")}`
    : ""
}


Note: If previously the "SAVE" tool is used, the immediate next step should be to sync the data. Use the "SYNC" tool to do so.
Note: If the goal is to "do nothing", make dataToBeSaved as an array with all fields as "do nothing".
Note: If the credentials are provided, use them to sign in as the immediate next step.
Note: if previusly the "SIGN_IN" tool is used, the immediate next step should be to use the "ACT" tool to sign in to LinkedIn using email and password.
Note: if dataToBeSaved is available, save it with the "SAVE" tool immediately.

Determine the immediate next step to take to achieve the goal. 

Important guidelines:
1. Break down complex actions into individual atomic steps
2. For ACT commands, use only one action at a time, such as:
   - Single click on a specific element
   - Type into a single input field
   - Select a single option
   - When on the LinkedIn feed page do not scroll down.
3. Avoid combining multiple actions in one instruction
4. If multiple actions are needed, they should be separate steps
5. If login is required, always prefer signing in by email & password. Use the variables USERNAME_OR_EMAIL and PASSWORD passed in the credentials . If user credentials for LinkedIn (USERNAME_OR_EMAIL and PASSWORD) are empty strings, use the "SIGN_IN" tool as the immediate next step.
6. When saving data, use the variables SUPABASE_URL and SUPABASE_KEY passed in the instruction.
7. If dataToBeSaved is available, save it with the "SAVE" tool. Once saved, use the "CLOSE" tool as the goal is considered to be achieved.
9. Use the "SAVE" tool once and only once in a session. 
10. If SYNC is used in the previous step, use the "CLOSE" tool next & return "close".`,
    },
  ];

  if (
    previousSteps.length > 0 &&
    previousSteps.some((step) => step.tool === "GOTO")
  ) {
    content.push({
      type: "image",
      image: (await runStagehand({
        sessionID,
        method: "SCREENSHOT",
      })) as string,
    });
  }

  if (previousExtraction) {
    content.push({
      type: "text",
      text: `The result of the previous ${
        Array.isArray(previousExtraction) ? "observation" : "extraction"
      } is: ${previousExtraction}.`,
    });
  }

  const message: CoreMessage = {
    role: "user",
    content,
  };

  const result = await generateObject({
    model: LLMClient,
    schema: z.object({
      text: z.string(),
      reasoning: z.string(),
      tool: z.enum([...STAGEHAND_METHODS, ...SUPABASE_METHODS, ...AMPERSAND_METHODS, ...CREDENTIALS_METHODS]),
      instruction: z.string(),
      dataToBeSaved: z.array(
        z.object({
          connection: z.array(z.object({
            name: z.string().describe("The name of the LinkedIn connection"),
            bio: z.string().describe("The bio of the LinkedIn connection"),
            url: z.string().describe("The URL of the LinkedIn connection' profile"),
            rest: z.record(z.string(), z.any()).optional().describe("Any other data to be saved that seems relevant but this is optional"),
          })).optional().describe("The data to be saved in the json format"), 
        })
      ).optional().describe("The data to be saved in the json format"), 
      credentials: z.object({
        usernameOrEmail: z.string().describe("The usernameOrEmail of the LinkedIn connection"),
        password: z.string().describe("The password of the LinkedIn connection"),
      }).optional().describe("The credentials to be used for the LinkedIn connection"),
    }),
    messages: [message],
  });

  return {
    result: result.object,
    previousSteps: [...previousSteps, result.object],
  };
}

export async function GET() {
  return NextResponse.json({ message: "Agent API endpoint ready" });
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { goal, sessionId, previousSteps = [], action } = body;
    console.log("action", action, previousSteps);
    if (!sessionId) {
      return NextResponse.json(
        { error: "Missing sessionId in request body" },
        { status: 400 }
      );
    }

    switch (action) {
      case "START": {
        if (!goal) {
          return NextResponse.json(
            { error: "Missing goal in request body" },
            { status: 400 }
          );
        }

        const url = "https://www.linkedin.com";
        const firstStep = {
          text: `Navigating to ${url}`,
          reasoning: "",
          tool: "GOTO" as const,
          instruction: url,
        };

        await runStagehand({
          sessionID: sessionId,
          method: "GOTO",
          instruction: url,
        });

        return NextResponse.json({
          success: true,
          result: firstStep,
          steps: [firstStep],
          done: false,
        });
      }

      case "GET_NEXT_STEP": {
        if (!goal) {
          return NextResponse.json(
            { error: "Missing goal in request body" },
            { status: 400 }
          );
        }

        const { result, previousSteps: newPreviousSteps } = await sendPrompt({
          goal,
          sessionID: sessionId,
          previousSteps,
        });

        return NextResponse.json({
          success: true,
          result,
          steps: newPreviousSteps,
          done: result.tool === "CLOSE",
        });
      }

      case "EXECUTE_STEP": {
        const { step } = body;
        console.log("step", step);
        if (!step) {
          return NextResponse.json(
            { error: "Missing step in request body" },
            { status: 400 }
          );
        }

        if (step.tool === "SAVE") {
          console.log("Saving to supabase", step);
          
          if (step.dataToBeSaved && step.dataToBeSaved.length > 0) {
            const connections = step.dataToBeSaved[0].connection;
            console.log("connections", step.dataToBeSaved, connections);
            if (connections) {
              const { data, error } = await supabase
                .from('connections')
                .insert(connections.map((conn: { name: string; bio: string; url: string; rest: object; }) => ({
                  name: conn.name,
                  bio: conn.bio,
                  profile_url: conn.url,
                  additional_data: conn.rest || {},
                  created_at: new Date().toISOString()
                })));

              console.log("Supabase response", data, error);
              if (error) {
                console.error("Error saving to Supabase:", error);
                return NextResponse.json(
                  { success: false, error: "Failed to save connections" },
                  { status: 500 }
                );
              }
            }
          }

          return NextResponse.json({
            success: true,
            done: false,
          });
        }
        else if (step.tool === "SYNC") {
          console.log("Start syncing to HubSpot via Amperand", step);
          return NextResponse.json({
            success: true,
            done: true,
          });
        }
        else {
          const extraction = await runStagehand({
            sessionID: sessionId,
            method: step.tool,
            instruction: step.instruction,
            credentials: step.credentials,
          });
          return NextResponse.json({
            success: true,
            extraction,
            done: step.tool === "CLOSE",
          });
        }
      }

      default:
        return NextResponse.json(
          { error: "Invalid action type" },
          { status: 400 }
        );
    }
  } catch (error) {
    console.error("Error in agent endpoint:", error);
    return NextResponse.json(
      { success: false, error: "Failed to process request" },
      { status: 500 }
    );
  }
}
