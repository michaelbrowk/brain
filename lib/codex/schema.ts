/** The shape Codex has to answer in, as OpenAI's structured output takes it:
 *  every key required, an absent one written as null. What comes back is
 *  still read as a stranger's text (`assemble.ts`). */
export const CODEX_ANSWER_SCHEMA = {
  "type": "object",
  "additionalProperties": false,
  "required": [
    "headline",
    "suggestions",
    "widgets"
  ],
  "properties": {
    "headline": {
      "type": "string"
    },
    "suggestions": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "ref",
          "press",
          "text",
          "why"
        ],
        "properties": {
          "ref": {
            "type": "string"
          },
          "press": {
            "$ref": "#/$defs/press"
          },
          "text": {
            "type": "string"
          },
          "why": {
            "type": "string"
          }
        }
      }
    },
    "widgets": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "id",
          "title",
          "size",
          "sticker",
          "relevance",
          "blocks"
        ],
        "properties": {
          "id": {
            "type": "string"
          },
          "title": {
            "type": "string"
          },
          "size": {
            "type": "string",
            "enum": [
              "small",
              "medium",
              "large"
            ]
          },
          "sticker": {
            "type": "boolean"
          },
          "relevance": {
            "type": "number"
          },
          "blocks": {
            "type": "array",
            "items": {
              "anyOf": [
                {
                  "type": "object",
                  "additionalProperties": false,
                  "required": [
                    "type",
                    "text",
                    "strong"
                  ],
                  "properties": {
                    "type": {
                      "type": "string",
                      "enum": [
                        "text"
                      ]
                    },
                    "text": {
                      "type": "string"
                    },
                    "strong": {
                      "type": "boolean"
                    }
                  }
                },
                {
                  "type": "object",
                  "additionalProperties": false,
                  "required": [
                    "type",
                    "value",
                    "unit",
                    "note"
                  ],
                  "properties": {
                    "type": {
                      "type": "string",
                      "enum": [
                        "number"
                      ]
                    },
                    "value": {
                      "type": "string"
                    },
                    "unit": {
                      "type": [
                        "string",
                        "null"
                      ]
                    },
                    "note": {
                      "type": [
                        "string",
                        "null"
                      ]
                    }
                  }
                },
                {
                  "type": "object",
                  "additionalProperties": false,
                  "required": [
                    "type",
                    "value",
                    "note"
                  ],
                  "properties": {
                    "type": {
                      "type": "string",
                      "enum": [
                        "progress"
                      ]
                    },
                    "value": {
                      "type": "number"
                    },
                    "note": {
                      "type": [
                        "string",
                        "null"
                      ]
                    }
                  }
                },
                {
                  "type": "object",
                  "additionalProperties": false,
                  "required": [
                    "type",
                    "items"
                  ],
                  "properties": {
                    "type": {
                      "type": "string",
                      "enum": [
                        "bars"
                      ]
                    },
                    "items": {
                      "type": "array",
                      "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": [
                          "label",
                          "value",
                          "current"
                        ],
                        "properties": {
                          "label": {
                            "type": "string"
                          },
                          "value": {
                            "type": "number"
                          },
                          "current": {
                            "type": "boolean"
                          }
                        }
                      }
                    }
                  }
                },
                {
                  "type": "object",
                  "additionalProperties": false,
                  "required": [
                    "type",
                    "items"
                  ],
                  "properties": {
                    "type": {
                      "type": "string",
                      "enum": [
                        "list"
                      ]
                    },
                    "items": {
                      "type": "array",
                      "items": {
                        "type": "object",
                        "additionalProperties": false,
                        "required": [
                          "text",
                          "detail",
                          "ref",
                          "press"
                        ],
                        "properties": {
                          "text": {
                            "type": "string"
                          },
                          "detail": {
                            "type": [
                              "string",
                              "null"
                            ]
                          },
                          "ref": {
                            "type": [
                              "string",
                              "null"
                            ]
                          },
                          "press": {
                            "anyOf": [
                              {
                                "$ref": "#/$defs/press"
                              },
                              {
                                "type": "null"
                              }
                            ]
                          }
                        }
                      }
                    }
                  }
                }
              ]
            }
          }
        }
      }
    }
  },
  "$defs": {
    "press": {
      "type": "string",
      "enum": [
        "open",
        "today",
        "tomorrow",
        "someday",
        "done"
      ]
    }
  }
};
