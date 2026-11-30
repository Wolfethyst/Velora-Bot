import OBSWebSocket from "obs-websocket-js";
import prismaClient from "@prisma/client";
import { CooldownStore } from "./cooldown.js";

const { PrismaClient } = prismaClient;

export const cooldown = new CooldownStore();
export const obs = new OBSWebSocket();
export const prisma = new PrismaClient();
