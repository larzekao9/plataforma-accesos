"use client";
import { useState } from "react";
import { rutaDeMedio, type MedioDeMensaje } from "./medio-chat-ruta";

const NOMBRE = { imagen: "Foto", video: "Video", audio: "Audio" } as const;

/** La foto, el video o el audio de un mensaje; si el archivo ya no existe, lo dice.
 *  El alto es fijo para que el chat no salte ni pierda el final mientras cargan. */
export function MedioChat({ mensaje, delCliente }: { mensaje: MedioDeMensaje; delCliente: boolean }) {
  const [fallo, setFallo] = useState(false);
  const medio = rutaDeMedio(mensaje);
  if (!medio) return null;
  if (fallo) return <p className="mb-1 text-xs italic opacity-75">{NOMBRE[medio.clase]}: el archivo ya no está disponible</p>;
  const alFallar = () => setFallo(true);
  if (medio.clase === "video") return <video src={medio.src} controls preload="metadata" playsInline onError={alFallar} aria-label="Video del chat" className="mb-1 h-72 max-w-full rounded-lg bg-black" />;
  if (medio.clase === "audio") return <audio src={medio.src} controls preload="metadata" onError={alFallar} aria-label="Audio del chat" className="mb-1 w-64 max-w-full" />;
  return (
    <a href={medio.src} target="_blank" rel="noreferrer" title="Ver en grande">
      <img src={medio.src} alt={delCliente ? "Foto que envió el cliente" : "Foto que envió el agente"} loading="lazy" onError={alFallar} className="mb-1 h-72 max-w-full rounded-lg object-contain" />
    </a>
  );
}
