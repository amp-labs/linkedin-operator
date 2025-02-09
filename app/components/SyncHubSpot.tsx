import { useState } from "react";
import posthog from "posthog-js";

const PROJECT_ID = process.env.NEXT_PUBLIC_AMPERAND_PROJECT_ID!;
const API_KEY = process.env.NEXT_PUBLIC_AMPERAND_API_KEY!;
const GROUP_REF = process.env.NEXT_PUBLIC_AMPERAND_GROUP_REF!;
const CONSUMER_REF = "test-consumer-" + Date.now().toString();
const PROVIDER = "hubspot";

interface SyncHubSpotProps {
  onSyncSuccess: () => void;
}

export default function SyncHubSpot({ onSyncSuccess }: SyncHubSpotProps) {
  const [connections, setConnections] = useState([]);
  const [error, setError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSyncSuccessful, setIsSyncSuccessful] = useState(false);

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
        setIsSyncSuccessful(true);
        onSyncSuccess();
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

  const handleConnect = () => {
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
      fetch("https://api.withampersand.com/v1/oauth-connect", options)
        .then((response) => response.text())
        .then((response) => {
          console.log("OAuth url for HubSpot: ", response);
          const newWindow = window.open(String(response), "_blank");
          if (newWindow) {
            const timer = setInterval(() => {
              if (newWindow.closed) {
                clearInterval(timer);
                handleConnectionCheck();
              }
            }, 500);
          } else {
          }
        })
        .catch((err) => console.error(err));
    }
  };

  const handleConnectionCheck = () => {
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
        console.log("Current connections for HubSpot for this user: ", response);
        setConnections(response);
        if (response?.[0]?.id) {
          createInstallation(response[0].id);
        }
        if (Object.keys(response || []).length > 0) {
          setError(null);
        } else {
          setError("Failed to connect to HubSpot");
        }
      })
      .catch((err) => {
        setError(err);
      });
  };

  const createInstallation = (connectionId: string) => {
    const options = {
      method: "POST",
      headers: {
        "X-Api-Key": API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        groupRef: GROUP_REF,
        connectionId: connectionId,
        config: {
          createdBy: "api:create-installation",
          content: {
            provider: "hubspot",
            read: { objects: {} },
            write: { objects: {} },
            proxy: { enabled: true },
          },
        },
      }),
    };

    fetch(
      `https://api.withampersand.com/v1/projects/${PROJECT_ID}/integrations/${process.env.NEXT_PUBLIC_AMPERAND_HUBSPOT_INTEGRATION_ID}/installations`,
      options
    )
      .then((response) => response.json())
      .then((response) =>
        console.log("Installation created for HubSpot: ", response)
      )
      .catch((err) => console.error(err));
  };

  return (
    <div className="mt-4 space-y-2">
      {connections?.length < 1 && (
        <button
          className="w-full px-4 py-2 bg-orange-600 text-white rounded-lg hover:bg-orange-700 disabled:bg-orange-400"
          onClick={handleConnect}
          disabled={connections?.length >= 1}
        >
          {connections?.length >= 1 ? "Connected" : "Connect"}
        </button>
      )}
      {error && <p className="text-red-500 text-xs">{error}</p>}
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
  );
} 