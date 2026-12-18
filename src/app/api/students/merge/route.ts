import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { requireAdmin } from "@/lib/auth-guard";

export const dynamic = "force-dynamic";

function normalizeName(value: unknown) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function nonEmptyFields<T extends Record<string, any>>(
  ...sources: Array<T | null | undefined>
): T {
  const result: Record<string, any> = {};
  for (const source of sources) {
    if (!source) continue;
    for (const [key, value] of Object.entries(source)) {
      if (
        result[key] === undefined &&
        value !== null &&
        value !== undefined &&
        value !== ""
      ) {
        result[key] = value;
      }
    }
  }
  return result as T;
}

export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;

  try {
    const body = await request.json();
    const toIds = Array.isArray(body.keepRecordIds)
      ? body.keepRecordIds.map(String)
      : [];
    const fromIds = Array.isArray(body.mergeRecordIds)
      ? body.mergeRecordIds.map(String)
      : [];
    const keepProfileId = String(body.keepProfileRecordId || "");
    const parentSourceId = String(body.parentSourceRecordId || "");

    const validIds = (ids: string[]) =>
      ids.length > 0 && ids.every((id) => ObjectId.isValid(id));
    if (
      !validIds(toIds) ||
      !validIds(fromIds) ||
      !ObjectId.isValid(keepProfileId) ||
      !ObjectId.isValid(parentSourceId)
    ) {
      return NextResponse.json(
        { error: "Select two valid student records to merge." },
        { status: 400 },
      );
    }
    if (
      new Set([...toIds, ...fromIds]).size !==
      toIds.length + fromIds.length
    ) {
      return NextResponse.json(
        { error: "The selected student records overlap." },
        { status: 400 },
      );
    }
    if (
      !toIds.includes(keepProfileId) ||
      (!toIds.includes(parentSourceId) && !fromIds.includes(parentSourceId))
    ) {
      return NextResponse.json(
        {
          error:
            "The profile or parent contact is outside the selected students.",
        },
        { status: 400 },
      );
    }

    const { db } = await connectToDatabase();
    const allIds = [...toIds, ...fromIds];
    const objectIds = allIds.map((id) => new ObjectId(id));
    const [studentDocs, registrationDocs] = await Promise.all([
      db
        .collection("students")
        .find({ _id: { $in: objectIds } })
        .toArray(),
      db
        .collection("student_registrations")
        .find({ _id: { $in: objectIds } })
        .toArray(),
    ]);

    const studentDocsById = new Map(
      studentDocs.map((doc: any) => [doc._id.toString(), doc]),
    );
    const registrationsById = new Map(
      registrationDocs.map((doc: any) => [doc._id.toString(), doc]),
    );

    const resolveRecord = async (id: string) => {
      const directStudent = studentDocsById.get(id);
      if (directStudent) return directStudent;
      const directRegistration = registrationsById.get(id);
      if (directRegistration) return directRegistration;
      const studentByRegistration = await db
        .collection("students")
        .findOne({ registrationId: id });
      if (studentByRegistration) return studentByRegistration;
      return null;
    };

    const [keepProfile, parentSource, keepRecord, mergeRecord] =
      await Promise.all([
        resolveRecord(keepProfileId),
        resolveRecord(parentSourceId),
        resolveRecord(toIds[0]),
        resolveRecord(fromIds[0]),
      ]);
    if (!keepProfile || !parentSource || !keepRecord || !mergeRecord) {
      return NextResponse.json(
        { error: "One or more selected student records could not be found." },
        { status: 404 },
      );
    }

    const keepName = keepProfile.childInfo || {};
    const mergeName = mergeRecord.childInfo || {};
    const keepFirst = normalizeName(keepName.firstName).split(" ")[0];
    const mergeFirst = normalizeName(mergeName.firstName).split(" ")[0];
    if (
      !keepFirst ||
      keepFirst !== mergeFirst ||
      normalizeName(keepName.lastName) !== normalizeName(mergeName.lastName)
    ) {
      return NextResponse.json(
        {
          error:
            "Only profiles with the same first name and last name can be merged.",
        },
        { status: 400 },
      );
    }

    const keepChildInfo = nonEmptyFields(
      keepProfile.childInfo,
      mergeRecord.childInfo,
    );
    const parentInfo = nonEmptyFields(
      parentSource.parentInfo,
      keepRecord.parentInfo,
      mergeRecord.parentInfo,
    );
    const emergencyContact = nonEmptyFields(
      keepProfile.emergencyContact,
      mergeRecord.emergencyContact,
    );
    const now = new Date();
    const mergeAudit = {
      mergedAt: now,
      mergedBy: auth.user.email || auth.user.uid,
      keptRecordId: keepProfileId,
      mergedRecordIds: fromIds,
      parentSourceRecordId: parentSourceId,
    };

    const registrationIds = new Set<string>(allIds);
    for (const doc of studentDocs) {
      if (doc.registrationId && ObjectId.isValid(doc.registrationId))
        registrationIds.add(String(doc.registrationId));
    }
    const registrationObjectIds = [...registrationIds]
      .filter(ObjectId.isValid)
      .map((id) => new ObjectId(id));
    const studentObjectIds = objectIds;

    const eventPassContactFields: Record<string, unknown> = {};
    if (parentInfo.name) eventPassContactFields["familyClaim.matchedParentName"] = parentInfo.name;
    if (parentInfo.email) eventPassContactFields.buyerEmail = parentInfo.email;
    if (parentInfo.phone) eventPassContactFields.buyerContactNumber = parentInfo.phone;
    const eventPassUpdateStage: Record<string, unknown> = {
      ...eventPassContactFields,
      updatedAt: now,
    };
    if (parentInfo.name) {
      eventPassUpdateStage.attendees = {
        $let: {
          vars: {
            previousParentName: {
              $toLower: {
                $trim: {
                  input: { $toString: { $ifNull: ["$familyClaim.matchedParentName", ""] } },
                },
              },
            },
          },
          in: {
            $map: {
              input: { $ifNull: ["$attendees", []] },
              as: "attendee",
              in: {
                $cond: [
                  {
                    $or: [
                      { $eq: ["$$attendee.role", "guardian"] },
                      { $in: ["$$attendee.id", { $ifNull: ["$familyClaim.parentNameAttendeeIds", []] }] },
                      {
                        $and: [
                          { $ne: ["$$previousParentName", ""] },
                          {
                            $eq: [
                              {
                                $toLower: {
                                  $trim: {
                                    input: { $toString: { $ifNull: ["$$attendee.fullName", ""] } },
                                  },
                                },
                              },
                              "$$previousParentName",
                            ],
                          },
                        ],
                      },
                    ],
                  },
                  { $mergeObjects: ["$$attendee", { fullName: parentInfo.name }] },
                  "$$attendee",
                ],
              },
            },
          },
        },
      };
      eventPassUpdateStage["familyClaim.parentNameAttendeeIds"] = {
        $setUnion: [
          { $ifNull: ["$familyClaim.parentNameAttendeeIds", []] },
          {
            $map: {
              input: {
                $filter: {
                  input: { $ifNull: ["$attendees", []] },
                  as: "attendee",
                  cond: {
                    $or: [
                      { $eq: ["$$attendee.role", "guardian"] },
                      {
                        $and: [
                          {
                            $ne: [
                              {
                                $toLower: {
                                  $trim: {
                                    input: { $toString: { $ifNull: ["$familyClaim.matchedParentName", ""] } },
                                  },
                                },
                              },
                              "",
                            ],
                          },
                          {
                            $eq: [
                              {
                                $toLower: {
                                  $trim: {
                                    input: { $toString: { $ifNull: ["$$attendee.fullName", ""] } },
                                  },
                                },
                              },
                              {
                                $toLower: {
                                  $trim: {
                                    input: { $toString: { $ifNull: ["$familyClaim.matchedParentName", ""] } },
                                  },
                                },
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                },
              },
              as: "parentAttendee",
              in: "$$parentAttendee.id",
            },
          },
        ],
      };
    }

    const [studentUpdate, registrationUpdate, eventPassUpdate] = await Promise.all([
      db
        .collection("students")
        .updateMany(
          {
            $or: [
              { _id: { $in: studentObjectIds } },
              { registrationId: { $in: [...registrationIds] } },
            ],
          },
          {
            $set: {
              childInfo: keepChildInfo,
              parentInfo,
              emergencyContact,
              updatedAt: now,
            },
            $push: { mergeHistory: mergeAudit } as any,
          },
        ),
      db
        .collection("student_registrations")
        .updateMany(
          { _id: { $in: registrationObjectIds } },
          {
            $set: {
              childInfo: keepChildInfo,
              parentInfo,
              emergencyContact,
              updatedAt: now,
            },
            $push: { mergeHistory: mergeAudit } as any,
          },
        ),
      registrationObjectIds.length && Object.keys(eventPassContactFields).length
        ? db.collection("event_passes").updateMany(
            { "familyClaim.matchedRegistrationId": { $in: [...registrationIds] } },
            [{ $set: eventPassUpdateStage }],
          )
        : Promise.resolve({ modifiedCount: 0 }),
    ]);

    return NextResponse.json({
      success: true,
      message:
        "Student records merged. Enrollment and payment history were preserved.",
      updatedStudentRecords: studentUpdate.modifiedCount,
      updatedRegistrationRecords: registrationUpdate.modifiedCount,
      updatedEventPassRecords: eventPassUpdate.modifiedCount,
    });
  } catch (error: any) {
    console.error("[students merge]", error);
    return NextResponse.json(
      { error: "Failed to merge student records." },
      { status: 500 },
    );
  }
}
