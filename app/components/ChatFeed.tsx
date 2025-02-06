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

const PROJECT_ID = process.env.NEXT_PUBLIC_AMPERAND_PROJECT_ID!;
const API_KEY = process.env.NEXT_PUBLIC_AMPERAND_API_KEY!;
const GROUP_REF = process.env.NEXT_PUBLIC_AMPERAND_GROUP_REF!;
const CONSUMER_REF = "test-consumer-" + Date.now().toString();
const PROVIDER = "hubspot";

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

  const [connections, setConnections] = useState([]);
  const [error, setError] = useState<string | null>(null);

  console.log("contextId", contextId);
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

  const [showConfetti, setShowConfetti] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSyncSuccessful, setIsSyncSuccessful] = useState(false);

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

  useEffect(() => {
    console.log("useEffect called");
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

            // Continue with subsequent steps
            while (true) {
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
              console.log("executeData", executeData);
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
        } catch (error) {
          console.error("Session initialization error:", error);
        } finally {
          setIsLoading(false);
        }
      }
    };

    initializeSession();
  }, [initialMessage]);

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

  // Add this new function to handle sync
  const handleSync = async () => {
    setIsSyncing(true);
    try {
      const response = await fetch("/api/sync", {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
      });

      const data = await response.json();

      if (data.success) {
        // You might want to show a success message or update UI
        setIsSyncSuccessful(true);
        posthog.capture("sync_contacts_success", {
          total_processed: data.total_processed,
          successful_syncs: data.successful_syncs,
        });
      } else {
        console.error("Sync failed:", data.error);
      }
    } catch (error) {
      console.error("Error syncing contacts:", error);
    } finally {
      setIsSyncing(false);
    }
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
            console.log("Session URL:", uiState.sessionUrl);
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
                      <div className="mt-4 space-y-2">
                        {connections?.length < 1 && (
                          <button
                            className="w-full px-4 py-2 bg-orange-600 text-white rounded-lg hover:bg-orange-700 disabled:bg-orange-400"
                            onClick={() => {
                              const options = {
                                method: "POST",
                                headers: { "Content-Type": "text/json" },
                                body: JSON.stringify({
                                  projectId: PROJECT_ID,
                                  groupRef: GROUP_REF,
                                  consumerRef: CONSUMER_REF,
                                  provider: PROVIDER,
                                }),
                              };
                              if (connections.length < 1) {
                                setIsLoading(true);
                                fetch(
                                  "https://api.withampersand.com/v1/oauth-connect",
                                  options
                                )
                                  .then((response) => response.text())
                                  .then((response) => {
                                    console.log(
                                      "OAuth url for HubSpot: ",
                                      response
                                    );
                                    setIsLoading(true);
                                    const newWindow = window.open(
                                      String(response),
                                      "_blank"
                                    );
                                    if (newWindow) {
                                      const timer = setInterval(() => {
                                        if (newWindow.closed) {
                                          clearInterval(timer);
                                          const options = {
                                            method: "GET",
                                            headers: { "X-Api-Key": API_KEY },
                                          };

                                          fetch(
                                            `https://api.withampersand.com/v1/projects/${PROJECT_ID}/connections?provider=${PROVIDER}&groupRef=${GROUP_REF}&consumerRef=${CONSUMER_REF}`,
                                            options
                                          )
                                            .then((response) => response.json())
                                            .then((response) => {
                                              console.log(
                                                "Current connections for HubSpot for this user: ",
                                                response
                                              );
                                              setConnections(response);
                                              // Create installation for this integration

                                              const options = {
                                                method: "POST",
                                                headers: {
                                                  "X-Api-Key": API_KEY,
                                                  "Content-Type":
                                                    "application/json",
                                                },
                                                body: JSON.stringify({
                                                  groupRef: GROUP_REF,
                                                  connectionId: response[0].id,
                                                  config: {
                                                    createdBy:
                                                      "api:create-installation",
                                                    content: {
                                                      provider: "hubspot",
                                                      read: {
                                                        objects: {},
                                                      },
                                                      write: {
                                                        objects: {},
                                                      },
                                                      proxy: {
                                                        enabled: true,
                                                      },
                                                    },
                                                  },
                                                }),
                                              };

                                              fetch(
                                                `https://api.withampersand.com/v1/projects/${PROJECT_ID}/integrations/${process.env.NEXT_PUBLIC_AMPERAND_HUBSPOT_INTEGRATION_ID}/installations`,
                                                options
                                              )
                                                .then((response) =>
                                                  response.json()
                                                )
                                                .then((response) =>
                                                  console.log(
                                                    "Installation created for HubSpot: ",
                                                    response
                                                  )
                                                )
                                                .catch((err) =>
                                                  console.error(err)
                                                );

                                              if (
                                                Object.keys(response || [])
                                                  .length > 0
                                              ) {
                                                setError(null);
                                              } else {
                                                setError(
                                                  "Failed to connect to HubSpot"
                                                );
                                              }
                                              setIsLoading(false);
                                            })
                                            .catch((err) => {
                                              setError(err);
                                              setIsLoading(false);
                                            });
                                        }
                                      }, 500);
                                    } else {
                                      setIsLoading(false);
                                    }
                                  })
                                  .catch((err) => console.error(err));
                              }
                            }}
                            disabled={connections?.length >= 1}
                          >
                            {connections?.length >= 1 ? "Connected" : "Connect"}
                          </button>
                        )}
                        {error && (
                          <p className="text-red-500 text-xs">{error}</p>
                        )}
                        {connections?.length >= 1 && (
                          <button
                            className="w-full px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:bg-green-400"
                            onClick={handleSync}
                            disabled={isSyncing || isSyncSuccessful}
                          >
                            {isSyncing
                              ? "Syncing..."
                              : isSyncSuccessful
                              ? "Sync Successful"
                              : "Sync Contacts to HubSpot"}
                          </button>
                        )}
                      </div>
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
