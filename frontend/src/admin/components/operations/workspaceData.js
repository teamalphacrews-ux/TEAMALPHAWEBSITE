import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { operationAPI, operationAuth, operationError } from "./operationsUtils";
export const workspaceRequest = async (method, path, data, signal) =>
  (await axios({ method, url: operationAPI + path, data, signal, ...operationAuth() }))
    .data;
export function useWorkspaceData(paths, tabReads = null) {
  const key = paths.map(path => path || "").join("|");
  const snapshot = tabReads?.get(key);
  const [data, setData] = useState(snapshot ? [snapshot] : []),
    [loading, setLoading] = useState(!snapshot),
    [error, setError] = useState("");
  const sequence = useRef(0);
  const currentRead = useRef(null);
  const fetchData = useCallback(() => {
    const id = ++sequence.current;
    currentRead.current?.abort();
    const controller = tabReads ? new AbortController() : null;
    currentRead.current = controller;
    const remember = key && tabReads?.begin(key);
    return Promise.all(
      key.split("|").map((path) => path ? workspaceRequest("get", path, undefined, controller?.signal) : Promise.resolve([])),
    )
      .then((result) => {
        if (id === sequence.current) {
          if (remember && result.length === 1 && Array.isArray(result[0])) remember(result[0]);
          setData(result);
          setError("");
        }
      })
      .catch((err) => {
        if (id === sequence.current) {
          if (tabReads && [401, 403].includes(err.response?.status)) setData([]);
          setError(
            operationError(
              err,
              "Your workspace could not be loaded. Please try again.",
            ),
          );
        }
      })
      .finally(() => {
        if (id === sequence.current) setLoading(false);
      });
  }, [key, tabReads]);
  const reload = useCallback(() => {
    setLoading(true);
    return fetchData();
  }, [fetchData]);
  useEffect(() => {
    const guard = sequence;
    const pending = currentRead;
    const cancel = tabReads?.revalidate(key, fetchData);
    if (!tabReads) fetchData();
    return () => {
      cancel?.();
      guard.current++;
      pending.current?.abort();
    };
  }, [fetchData, key, tabReads]);
  return { data, loading, error, reload };
}
export const recordDate = (value) =>
  value
    ? new Date(value).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "Not scheduled";
export const rupees = (value) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
export const recordError = (error) =>
  operationError(error, "Your changes could not be saved. Please try again.");
