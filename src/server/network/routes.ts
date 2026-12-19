import { DeckResponse } from '../../shared/interfaces/DeckResponse';
import { ObjectId } from 'mongodb';
import {Request, Response} from 'express';
import { requireAuth, optionalAuth, AuthenticatedRequest } from '../middleware/auth';
import { requireBanlistAdmin } from '../middleware/banlistAdmin';
import { getDatabase } from '../utils/database.util';
import { BanlistInputError, getSrlStatusOptions, getSrlTitleFilter, updateBanlistEntry } from '../services/api/BanlistService';
import { ExpressApp } from '../interfaces/ExpressTypes';
import decksController from '../controllers/decks.controller';
import publishedDecksController from '../controllers/publishedDecks.controller';
import { DeckValidationError, validateDeckCompositionByIds } from "../services/api/DeckValidationService";
import { parseCardPagination, parseCardSearch } from "../utils/queryValidation.util";
import { AliasTakenError, AliasValidationError, deleteAliasForUser, getAliasForUser, setAliasForUser } from "../services/api/AliasService";
import { specialDeckFieldForCardType } from "@/shared/deckComposition";
import { RoomService } from "../services/game/RoomService";
import { passwordOrUndefined } from "../services/game/roomPassword";
import { issueAdmissionGrant, ROOM_ADMISSION_COOKIE, ROOM_ADMISSION_TTL_MS } from "./roomAdmissionTicket";
import { loadOwnedToolboxDeck, ltbRoutes, sendAuthenticatedToolboxDeck } from "./ltb.routes";

const roomService = new RoomService();

const setAdmissionCookie = (res: Response, token: string) => {
  res.cookie(ROOM_ADMISSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: ROOM_ADMISSION_TTL_MS,
    path: "/",
  });
};

export const routes = (app: ExpressApp) => {
  app.get('/healthz', (req: Request, res: Response) => {
    console.log('Health check endpoint called');
    res.send('ok');
  });
  
  app.get("/api/me/alias", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    return res.send({ alias: await getAliasForUser(req.user!.id) });
  });

  app.put("/api/me/alias", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      return res.send({ alias: await setAliasForUser(req.user!.id, req.body?.alias) });
    } catch (error) {
      if (error instanceof AliasValidationError) return res.status(400).send({ error: error.message });
      if (error instanceof AliasTakenError) return res.status(409).send({ error: error.message });
      throw error;
    }
  });

  app.delete("/api/me/alias", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const fallbackPublicName = req.user!.name ?? req.user!.email ?? "Unknown Author";
    await deleteAliasForUser(req.user!.id, fallbackPublicName);
    return res.status(204).end();
  });

  app.post("/createRoom", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (typeof req.body?.roomName !== "string" || !req.body.roomName.trim() || req.body.roomName.length > 100) {
      return res.status(400).send("roomName must be a non-empty string of at most 100 characters");
    }
    if (req.body.roomPassword !== undefined && (typeof req.body.roomPassword !== "string" || req.body.roomPassword.length > 200)) {
      return res.status(400).send("roomPassword must be a string of at most 200 characters");
    }
    const playerName = await getAliasForUser(req.user!.id) ?? req.user!.name ?? req.user!.email ?? "Player";
    if (roomService.getRoom(req.body.roomName)) {
      return res.status(400).send("roomName " + req.body.roomName + " already exists");
    }
  
    try {
      const deck = await getDatabase().collection<DeckResponse>("decks").findOne({ _id: new ObjectId(req.body.deckId), userId: req.user!.id });
      if (!deck?.legion || !deck?.cards_in_deck) {
        return res.status(400).send("deckId " + req.body.deckId + " is invalid");
      }
      if (req.body.p2DeckId) {
        const p2Deck = await getDatabase().collection<DeckResponse>("decks").findOne({ _id: new ObjectId(req.body.p2DeckId), userId: req.user!.id });
        if (!p2Deck?.legion || !p2Deck?.cards_in_deck) {
          return res.status(400).send("p2DeckId " + req.body.p2DeckId + " is invalid");
        }
      }
    } catch {
      return res.status(400).send("deckId " + req.body.deckId + " is invalid");
    }
    await roomService.createRoom(req.body.roomName, {
      sandboxMode: Boolean(req.body.sandboxMode),
      password: passwordOrUndefined(req.body.roomPassword),
    });
    const admissionToken = issueAdmissionGrant({
      roomId: req.body.roomName,
      userId: req.user!.id,
      playerName,
      deckId: req.body.deckId,
      p2DeckId: req.body.p2DeckId || undefined,
    });
    setAdmissionCookie(res, admissionToken);
    return res.status(201).send({ roomName: req.body.roomName, playerName, admissionToken });
  });
  
  app.post("/joinRoom", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (typeof req.body?.roomName !== "string" || !req.body.roomName.trim() || req.body.roomName.length > 100) {
      return res.status(400).send("roomName must be a non-empty string of at most 100 characters");
    }
    if (req.body.roomPassword !== undefined && (typeof req.body.roomPassword !== "string" || req.body.roomPassword.length > 200)) {
      return res.status(400).send("roomPassword must be a string of at most 200 characters");
    }
    const playerName = await getAliasForUser(req.user!.id) ?? req.user!.name ?? req.user!.email ?? "Player";
    if (!roomService.getRoom(req.body.roomName)) {
      return res.status(400).send("roomName " + req.body.roomName + " does not exist");
    }
  
    if (!(await roomService.mayJoin(req.body.roomName, req.body.roomPassword))) {
      return res.status(400).send("password is incorrect");
    }
  
    try {
      const deck: DeckResponse = await getDatabase().collection<DeckResponse>("decks").findOne({ _id: new ObjectId(req.body.deckId), userId: req.user!.id });
      if (!deck?._id || !deck?.legion || !deck?.cards_in_deck) {
        return res.status(400).send("deckId " + req.body.deckId + " is invalid");
      }
    } catch {
      return res.status(400).send("deckId " + req.body.deckId + " is invalid");
    }
    const admissionToken = issueAdmissionGrant({
      roomId: req.body.roomName,
      userId: req.user!.id,
      playerName,
      deckId: req.body.deckId,
    });
    setAdmissionCookie(res, admissionToken);
    return res.send({ roomName: req.body.roomName, playerName, admissionToken });
  })

  app.get("/api/cards", async (req: Request, res: Response) => {
    const {legion, pageSize, page, query: search, type, rarity, set, srlStatus} = req.query

    const db = getDatabase();
    let query: Record<string, unknown> = {};

    if (legion && typeof legion === 'string') {
      query = { "legion.names.0": legion };
    } else if (legion && Array.isArray(legion)) {
      query = { "legion.names.0": { $in: legion } };
    }
    if (type && typeof type === 'string') {
      query = { ...query, "card_type.names.0": type };
    } else if (type && Array.isArray(type)) {
      query = { ...query, "card_type.names.0": { $in: type } };
    }
    if (rarity && typeof rarity === 'string') {
      query = { ...query, "rarity.names.0": rarity };
    } else if (rarity && Array.isArray(rarity)) {
      query = { ...query, "rarity.names.0": { $in: rarity } };
    }
    if (set && typeof set === 'string') {
      query = { ...query, "set.names.0": set };
    } else if (set && Array.isArray(set)) {
      query = { ...query, "set.names.0": { $in: set } };
    }
    const requestedSrlStatuses = typeof srlStatus === 'string'
      ? [srlStatus]
      : Array.isArray(srlStatus)
        ? srlStatus.filter((status): status is string => typeof status === 'string')
        : [];
    if (requestedSrlStatuses.length) {
      query = { ...query, $and: [await getSrlTitleFilter(db, requestedSrlStatuses)] };
    }
    const literalSearch = parseCardSearch(search);
    if (literalSearch) {
      query["$or"] = [
        { title: { $regex: literalSearch, $options: "i" } },
        { "text": { $regex: literalSearch, $options: "i" } },
        { "card_code": { $regex: literalSearch, $options: "i" } }
      ]
    }

    const pagination = parseCardPagination(page, pageSize);
    const skipAmount = (pagination.page - 1) * pagination.pageSize;

    const cards = await db.collection("cards").find(query).sort({title: 1}).skip(skipAmount).limit(pagination.pageSize).toArray();

    res.send({cards, page: pagination.page, pageSize: pagination.pageSize, total: await db.collection("cards").countDocuments(query)});
  })

  app.get("/api/cards/filterOptions", async (req: Request, res: Response) => {
    const db = getDatabase();
    const legion = await db.collection("cards").distinct("legion.names.0", {});
    const type = await db.collection("cards").distinct("card_type.names.0", {});
    const rarity = await db.collection("cards").distinct("rarity.names.0", {});
    const set = await db.collection("cards").distinct("set.names.0", {});
    const srlStatus = await db.collection("banlist").distinct("status", { status: { $type: "string" } });
    return res.send({legion, type, rarity, set, srlStatus: getSrlStatusOptions(srlStatus)});
  }
  );

  app.post("/api/importDecks", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (typeof req.body?.id !== "string" || !/^\d{1,100}$/.test(req.body.id) || Object.keys(req.body).length !== 1) {
      return res.status(400).send("Send only a numeric Toolbox deck ID");
    }
    // Recheck ownership at save time, even if the browser previously previewed the deck.
    const deck = await loadOwnedToolboxDeck(req, res, req.body.id);
    if (!deck) return;
    const db = getDatabase();

    // Check if deck with this ID already exists for this user
    const existingDeckWithId = await db.collection("decks").findOne({
      id: deck.id,
      userId: req.user!.id
    });
    if (existingDeckWithId) {
      return res.status(400).send("You already have a deck with id " + deck.id);
    }
    const legion = deck.legion.toLowerCase() === "mythical-beasts"
      ? "Mythical Beasts"
      : deck.legion.charAt(0).toUpperCase() + deck.legion.slice(1).toLowerCase();

    const newDeck = {
      id: deck.id,
      name: deck.name,
      cards_in_deck: [] as ObjectId[],
      side_deck: [],
      warlords: [] as ObjectId[],
      synergies: [] as ObjectId[],
      veilRealms: [] as ObjectId[],
      guardians: [] as ObjectId[],
      tokens: [] as ObjectId[],
      legion,
      subtitle: deck.subtitle,
      userId: req.user!.id,
      created_at: new Date(),
      updated_at: new Date(),
    };

    const cards = db.collection("cards");
    const codes = deck.cards_in_deck.flatMap(card => card.code ? [card.code] : []);
    const titles = deck.cards_in_deck.flatMap(card => card.name ? [card.name] : []);
    const matches = await cards.find({
      $or: [{ card_code: { $in: codes } }, { title: { $in: titles } }],
    }, { projection: { card_code: 1, title: 1, card_type: 1 } }).toArray();
    for (const card of deck.cards_in_deck) {
      const match = (card.code && matches.find(item => item.card_code === card.code))
        || (card.name && matches.find(item => item.title === card.name));
      if (!match) return res.status(400).send("Card not found in the catalog: " + (card.code || card.name));
      const field = specialDeckFieldForCardType(match.card_type?.names?.[0]) ?? "cards_in_deck";
      newDeck[field].push(match._id);
    }
    try {
      await validateDeckCompositionByIds(newDeck as DeckResponse);
    } catch (error) {
      if (error instanceof DeckValidationError) return res.status(400).send(error.message);
      throw error;
    }
    const result = await db.collection("decks").insertOne(newDeck);
    return res.status(200).send({ _id: result.insertedId, ...newDeck });
  });

  app.get("/api/banlist", async (req: Request, res: Response) => {
    const db = getDatabase();
    const banlist = await db.collection("banlist").find({}).toArray();
    return res.send(banlist);
  }
  );

  app.post("/api/banlist", requireAuth, requireBanlistAdmin, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const updatedBanlist = await updateBanlistEntry(getDatabase(), req.body?.name, req.body?.status);
      return res.send(updatedBanlist);
    } catch (error) {
      if (error instanceof BanlistInputError) return res.status(400).send(error.message);
      throw error;
    }
  }
  );

  ltbRoutes(app);
  app.get("/api/toolboxDecks/:deckId", optionalAuth, sendAuthenticatedToolboxDeck);
  decksController(app);
  publishedDecksController(app);
}
