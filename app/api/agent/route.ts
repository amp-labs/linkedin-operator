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

type STAGEHAND_METHOD_TYPE = (typeof STAGEHAND_METHODS)[number];
type SUPABASE_METHOD_TYPE = (typeof SUPABASE_METHODS)[number];

type Step = {
  text: string;
  reasoning: string;
  tool: STAGEHAND_METHOD_TYPE | SUPABASE_METHOD_TYPE;
  instruction: string;
};

async function runStagehand({
  sessionID,
  method,
  instruction,
}: {
  sessionID: string;
  method: STAGEHAND_METHOD_TYPE;
  instruction?: string;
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
            LINKEDIN_USERNAME: process.env.LINKEDIN_USERNAME!,
            LINKEDIN_PASSWORD: process.env.LINKEDIN_PASSWORD!,
          },
        });
        break;

      case "EXTRACT": {
        const { extraction } = await page.extract(instruction!);
        return extraction;
      }

      case "OBSERVE":
        return await page.observe({
          instruction,
          useAccessibilityTree: true,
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
`
  )
  .join("\n")}`
    : ""
}

These are the variables available to you:
${process.env.LINKEDIN_USERNAME ? `LINKEDIN_USERNAME: ${process.env.LINKEDIN_USERNAME}` : ""}
${process.env.LINKEDIN_PASSWORD ? `LINKEDIN_PASSWORD: ${process.env.LINKEDIN_PASSWORD}` : ""}
${process.env.SUPABASE_URL ? `SUPABASE_URL: ${process.env.SUPABASE_URL}` : ""}
${process.env.SUPABASE_KEY ? `SUPABASE_KEY: ${process.env.SUPABASE_KEY}` : ""}

Determine the immediate next step to take to achieve the goal. 

Important guidelines:
1. Break down complex actions into individual atomic steps
2. For ACT commands, use only one action at a time, such as:
   - Single click on a specific element
   - Type into a single input field
   - Select a single option
3. Avoid combining multiple actions in one instruction
4. If multiple actions are needed, they should be separate steps
5. If login is required, always prefer signing in by email & password. Use the variables LINKEDIN_USERNAME and LINKEDIN_PASSWORD passed in the instruction.
6. When saving data, use the variables SUPABASE_URL and SUPABASE_KEY passed in the instruction.
7. If dataToBeSaved is available, save it with the "SAVE" tool. Once saved, use the "CLOSE" tool as the goal can be considered achieved.

If the goal has been achieved, use the "CLOSE" tool & return "close".`,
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

  console.log("USER_MESSAGE", message);
  const result = await generateObject({
    model: LLMClient,
    schema: z.object({
      text: z.string(),
      reasoning: z.string(),
      tool: z.enum([...STAGEHAND_METHODS, ...SUPABASE_METHODS]),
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
    }),
    messages: [message],
  });

  console.log("RESULT", result);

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

    console.log("body", goal, sessionId, previousSteps, action);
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
        } else {
          const extraction = await runStagehand({
            sessionID: sessionId,
            method: step.tool,
            instruction: step.instruction,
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
