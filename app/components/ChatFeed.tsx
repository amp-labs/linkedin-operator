"use client";

import { motion } from "framer-motion";
import { useState, useEffect, useCallback, useRef } from "react";
import { useWindowSize } from "usehooks-ts";
import Image from "next/image";
import { useAtom } from "jotai/react";
import { contextIdAtom } from "../atoms";
import posthog from "posthog-js";
import ReactConfetti from "react-confetti";
import { ToolType } from "../api/agent/route";
import SyncHubSpot from "./SyncHubSpot";
import SignInForm from "./SignInForm";

const PROJECT_ID = process.env.NEXT_PUBLIC_AMPERAND_PROJECT_ID!;
const API_KEY = process.env.NEXT_PUBLIC_AMPERAND_API_KEY!;
const GROUP_REF = process.env.NEXT_PUBLIC_AMPERAND_GROUP_REF!;

interface ChatFeedProps {
  initialMessage?: string;
  onClose: () => void;
  url?: string;
}

export interface BrowserStep {
  text: string;
  reasoning: string;
  tool: ToolType;
  instruction: string;
  stepNumber?: number;
  credentials?: {
    usernameOrEmail: string;
    password: string;
  };
}

interface AgentState {
  sessionId: string | null;
  sessionUrl: string | null;
  steps: BrowserStep[];
  isLoading: boolean;
}

export default function ChatFeed({ initialMessage, onClose }: ChatFeedProps) {
  const [isLoading, setIsLoading] = useState(false);
  const { width } = useWindowSize();
  const isMobile = width ? width < 768 : false;
  const initializationRef = useRef(false);
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const [isAgentFinished, setIsAgentFinished] = useState(false);
  const [contextId, setContextId] = useAtom(contextIdAtom);
  const [showConfetti, setShowConfetti] = useState(false);
  const [isSyncSuccessful, setIsSyncSuccessful] = useState(false);
  const [isWaitingForHumanAction, setIsWaitingForHumanAction] = useState(false);

  const agentStateRef = useRef<AgentState>({
    sessionId: null,
    sessionUrl: null,
    steps: [],
    isLoading: false,
  });

  const [uiState, setUiState] = useState<{
    sessionId: string | null;
    sessionUrl: string | null;
    steps: BrowserStep[];
  }>({
    sessionId: null,
    sessionUrl: null,
    steps: [],
  });

  const scrollToBottom = useCallback(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop =
        chatContainerRef.current.scrollHeight;
    }
  }, []);

  useEffect(() => {
    if (
      uiState.steps.length > 0 &&
      (uiState.steps[uiState.steps.length - 1].tool === "CLOSE" ||
        uiState.steps[uiState.steps.length - 1].tool === "SYNC")
    ) {
      if (isSyncSuccessful) {
        setIsAgentFinished(true);
        setShowConfetti(true);
        setTimeout(() => setShowConfetti(false), 5000);
        fetch("/api/session", {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            sessionId: uiState.sessionId,
          }),
        });
      }
    }
  }, [uiState.sessionId, uiState.steps, isSyncSuccessful]);

  useEffect(() => {
    scrollToBottom();
  }, [uiState.steps, scrollToBottom]);

  const agentLoop = async (sessionData: {
    sessionId: string;
    contextId: string;
  }) => {
    while (true) {
      {
        // Get next step from LLM
        const nextStepResponse = await fetch("/api/agent", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            goal: initialMessage,
            sessionId: sessionData.sessionId,
            previousSteps: agentStateRef.current.steps,
            action: "GET_NEXT_STEP",
          }),
        });

        const nextStepData = await nextStepResponse.json();

        if (!nextStepData.success) {
          throw new Error("Failed to get next step");
        }

        // Add the next step to UI immediately after receiving it
        const nextStep = {
          ...nextStepData.result,
          stepNumber: agentStateRef.current.steps.length + 1,
        };

        agentStateRef.current = {
          ...agentStateRef.current,
          steps: [...agentStateRef.current.steps, nextStep],
        };

        setUiState((prev) => ({
          ...prev,
          steps: agentStateRef.current.steps,
        }));

        // Break after adding the CLOSE step to UI
        if (nextStepData.done || nextStepData.result.tool === "CLOSE") {
          break;
        }

        // If the agent is waiting for human action, break
        if (nextStepData.result.tool === "SIGN_IN") {
          console.log("Pausing agent loop", nextStepData.result?.tool);
          setIsWaitingForHumanAction(true);
          break;
        }

        // Execute the step
        let executeResponse;
        try {
          executeResponse = await fetch("/api/agent", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              sessionId: sessionData.sessionId,
              step: nextStepData.result,
              action: "EXECUTE_STEP",
            }),
          });
        } catch (error) {
          console.error("Deleting session:", error);
          await fetch("/api/session", {
            method: "DELETE",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              sessionId: sessionData.sessionId,
            }),
          });
          throw error;
        }

        const executeData = await executeResponse.json();
        posthog.capture("agent_execute_step", {
          goal: initialMessage,
          sessionId: sessionData.sessionId,
          contextId: sessionData.contextId,
          step: nextStepData.result,
        });

        if (!executeData.success) {
          throw new Error("Failed to execute step");
        }

        if (executeData.done) {
          break;
        }
      }
    }
  };

  // Add this new function to resume the agent loop
  const resumeAgentLoop = async () => {
    if (!uiState.sessionId || !contextId) return;

    setIsWaitingForHumanAction(false);
    console.log("Resuming agent loop");
    await agentLoop({ sessionId: uiState.sessionId, contextId });
  };

  useEffect(() => {
    console.log("useEffect called", initialMessage, isWaitingForHumanAction);
    const initializeSession = async () => {
      if (initializationRef.current) return;
      initializationRef.current = true;

      if (initialMessage && !agentStateRef.current.sessionId) {
        setIsLoading(true);
        try {
          const sessionResponse = await fetch("/api/session", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              contextId: contextId,
            }),
          });
          const sessionData = await sessionResponse.json();

          if (!sessionData.success) {
            throw new Error(sessionData.error || "Failed to create session");
          }

          setContextId(sessionData.contextId);

          agentStateRef.current = {
            ...agentStateRef.current,
            sessionId: sessionData.sessionId,
            sessionUrl: sessionData.sessionUrl.replace(
              "https://www.browserbase.com/devtools-fullscreen/inspector.html",
              "https://www.browserbase.com/devtools-internal-compiled/index.html"
            ),
          };

          setUiState({
            sessionId: sessionData.sessionId,
            sessionUrl: sessionData.sessionUrl.replace(
              "https://www.browserbase.com/devtools-fullscreen/inspector.html",
              "https://www.browserbase.com/devtools-internal-compiled/index.html"
            ),
            steps: [],
          });

          const response = await fetch("/api/agent", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              goal: initialMessage,
              sessionId: sessionData.sessionId,
              action: "START",
            }),
          });

          const data = await response.json();
          posthog.capture("agent_start", {
            goal: initialMessage,
            sessionId: sessionData.sessionId,
            contextId: sessionData.contextId,
          });

          if (data.success) {
            const newStep = {
              text: data.result.text,
              reasoning: data.result.reasoning,
              tool: data.result.tool,
              instruction: data.result.instruction,
              stepNumber: 1,
            };

            agentStateRef.current = {
              ...agentStateRef.current,
              steps: [newStep],
            };

            setUiState((prev) => ({
              ...prev,
              steps: [newStep],
            }));

            // Only start the agent loop if not waiting for human action
            if (!isWaitingForHumanAction) {
              await agentLoop(sessionData);
            }
          }
        } catch (error) {
          console.error("Session initialization error:", error);
        } finally {
          setIsLoading(false);
        }
      }
    };

    initializeSession();
  }, [initialMessage, isWaitingForHumanAction]);

  useEffect(() => {
    if (!PROJECT_ID || !API_KEY || !GROUP_REF) {
      console.error("Missing required environment variables");
      setError("Configuration error: Missing required environment variables");
    }
  }, []);

  // Spring configuration for smoother animations
  const springConfig = {
    type: "spring",
    stiffness: 350,
    damping: 30,
  };

  const containerVariants = {
    hidden: { opacity: 0, scale: 0.95 },
    visible: {
      opacity: 1,
      scale: 1,
      transition: {
        ...springConfig,
        staggerChildren: 0.1,
      },
    },
    exit: {
      opacity: 0,
      scale: 0.95,
      transition: { duration: 0.2 },
    },
  };

  const messageVariants = {
    hidden: { opacity: 0, y: 20 },
    visible: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: -20 },
  };

  return (
    <motion.div
      className="min-h-screen bg-gray-50 flex flex-col"
      variants={containerVariants}
      initial="hidden"
      animate="visible"
      exit="exit"
    >
      {showConfetti && (
        <ReactConfetti
          width={width}
          height={window.innerHeight}
          recycle={false}
          numberOfPieces={200}
          gravity={0.3}
        />
      )}
      <motion.nav
        className="flex justify-between items-center px-8 py-4 bg-white border-b border-gray-200 shadow-sm"
        initial={{ y: -20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ delay: 0.2 }}
      >
        <div className="flex items-center gap-2">
          <Image
            src="/favicon.svg"
            alt="Open Prospector"
            className="w-8 h-8"
            width={32}
            height={32}
          />
          <span className="font-ppneue text-gray-900">Open Prospector</span>
        </div>
        <motion.button
          onClick={onClose}
          className="px-4 py-2 hover:bg-gray-100 text-gray-600 hover:text-gray-900 transition-colors rounded-md font-ppsupply flex items-center gap-2"
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.98 }}
        >
          Close
          {!isMobile && (
            <kbd className="px-2 py-1 text-xs bg-gray-100 rounded-md">ESC</kbd>
          )}
        </motion.button>
      </motion.nav>
      <main className="flex-1 flex flex-col items-center p-6">
        <motion.div
          className="w-full max-w-[1280px] bg-white border border-gray-200 shadow-sm rounded-lg overflow-hidden"
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ delay: 0.3 }}
        >
          <div className="w-full h-12 bg-white border-b border-gray-200 flex items-center px-4">
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 rounded-full bg-red-500" />
              <div className="w-3 h-3 rounded-full bg-yellow-500" />
              <div className="w-3 h-3 rounded-full bg-green-500" />
            </div>
          </div>

          {(() => {
            console.debug("Session URL:", uiState.sessionUrl);
            return null;
          })()}

          <div className="flex flex-col md:flex-row">
            {uiState.sessionUrl && !isAgentFinished && (
              <div className="flex-1 p-6 border-b md:border-b-0 md:border-l border-gray-200 order-first md:order-last">
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 0.4 }}
                  className="w-full aspect-video"
                >
                  <iframe
                    src={uiState.sessionUrl}
                    className="w-full h-full"
                    sandbox="allow-same-origin allow-scripts allow-forms"
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    title="Browser Session"
                  />
                </motion.div>
              </div>
            )}

            {isAgentFinished && (
              <div className="flex-1 p-6 border-b md:border-b-0 md:border-l border-gray-200 order-first md:order-last">
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 0.4 }}
                  className="w-full aspect-video"
                >
                  <div className="w-full h-full border border-gray-200 rounded-lg flex items-center justify-center">
                    <p className="text-gray-500 text-center">
                      The agent has completed the task
                      <br />
                      &quot;{initialMessage}&quot;
                    </p>
                  </div>
                </motion.div>
              </div>
            )}

            <div className="md:w-[400px] p-6 min-w-0 md:h-[calc(56.25vw-3rem)] md:max-h-[calc(100vh-12rem)]">
              <div
                ref={chatContainerRef}
                className="h-full overflow-y-auto space-y-4"
              >
                {initialMessage && (
                  <motion.div
                    variants={messageVariants}
                    className="p-4 bg-blue-50 rounded-lg font-ppsupply"
                  >
                    <p className="font-semibold">Goal:</p>
                    <p>{initialMessage}</p>
                  </motion.div>
                )}

                {uiState.steps.map((step, index) => (
                  <motion.div
                    key={index}
                    variants={messageVariants}
                    className="p-4 bg-white border border-gray-200 rounded-lg font-ppsupply space-y-2"
                  >
                    <div className="flex justify-between items-center">
                      <span className="text-sm text-gray-500">
                        Step {step.stepNumber}
                      </span>
                      <span className="px-2 py-1 bg-gray-100 rounded text-xs">
                        {step.tool}
                      </span>
                    </div>

                    {step.tool === "SYNC" ? (
                      <SyncHubSpot
                        onSyncSuccess={() => setIsSyncSuccessful(true)}
                      />
                    ) : step.tool === "SIGN_IN" ? (
                      <SignInForm
                        onSubmit={async (credentials) => {
                          try {
                            console.log(
                              "Signing in with credentials:",
                              credentials
                            );
                            // Add the next step to UI immediately after receiving it
                            const nextStep = {
                              credentials: credentials,
                              text: "SIGN_TOOL is used to get credentials. The immediate next step is to sign in to LinkedIn using email and password, as the credentials are now provided. This will allow access to the network to find and save connections.",
                              reasoning:
                                "Since the goal is to find connections within the network and credentials are now provided, the next step is to sign in to LinkedIn. This will enable access to the user's network, allowing the retrieval and saving of connections.",
                              tool: "ACT" as ToolType,
                              instruction:
                                "Sign in to LinkedIn using email and password.",
                              stepNumber:
                                agentStateRef.current.steps.length + 1,
                            };

                            agentStateRef.current = {
                              ...agentStateRef.current,
                              steps: [...agentStateRef.current.steps, nextStep],
                            };
                            // Resume the ag  ent loop after successful sign in
                            await resumeAgentLoop();
                          } catch (error) {
                            console.error("Sign in error:", error);
                            throw error;
                          }
                        }}
                      />
                    ) : (
                      <>
                        <p className="font-medium">{step.text}</p>
                        <p className="text-sm text-gray-600">
                          <span className="font-semibold">Reasoning: </span>
                          {step.reasoning}
                        </p>
                      </>
                    )}
                  </motion.div>
                ))}
                {isLoading && (
                  <motion.div
                    variants={messageVariants}
                    className="p-4 bg-gray-50 rounded-lg font-ppsupply animate-pulse"
                  >
                    Processing...
                  </motion.div>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      </main>
    </motion.div>
  );
}
